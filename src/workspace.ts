import fs from "node:fs/promises";
import path from "node:path";
import { getDevIssueFixerWorkspacePath } from "./config.js";
import { logDebug, logInfo } from "./logger.js";

const AGENTS_FILENAME = "AGENTS.md";
const MEMORY_FILENAME = "MEMORY.md";
const MEMORY_ALT_FILENAME = "memory.md";
const MEMORY_DIRNAME = "memory";

/** Max chars for bootstrap injection (AGENTS + MEMORY + memory/today,yesterday). Older content truncated. */
export const MAX_BOOTSTRAP_CHARS = 32_000;
/** When compacting, keep MEMORY.md under this size (tail kept). */
export const MAX_MEMORY_MD_CHARS = 15_000;
/** When compacting, keep daily files for this many days. */
export const MEMORY_DAYS_TO_KEEP = 14;

export interface WorkspaceBootstrap {
  /** Combined content to inject: AGENTS.md + MEMORY.md + memory/today + memory/yesterday */
  content: string;
  hasAgents: boolean;
  hasMemory: boolean;
  memoryFilesLoaded: string[];
}

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function yesterdayISO(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function readFileIfPresent(filePath: string): Promise<string | null> {
  try {
    const content = await fs.readFile(filePath, "utf-8");
    return content;
  } catch {
    return null;
  }
}

/**
 * Load workspace bootstrap files: AGENTS.md, MEMORY.md (or memory.md),
 * and memory/YYYY-MM-DD.md for today and yesterday. Used to build agent context.
 */
export async function loadWorkspaceBootstrap(
  workspaceDir?: string,
): Promise<WorkspaceBootstrap> {
  const dir = workspaceDir ?? getDevIssueFixerWorkspacePath();
  const parts: string[] = [];
  let hasAgents = false;
  let hasMemory = false;
  const memoryFilesLoaded: string[] = [];

  const agentsPath = path.join(dir, AGENTS_FILENAME);
  const agentsContent = await readFileIfPresent(agentsPath);
  if (agentsContent?.trim()) {
    parts.push(`## ${AGENTS_FILENAME}\n\n${agentsContent.trim()}`);
    hasAgents = true;
  }

  const memoryPath = path.join(dir, MEMORY_FILENAME);
  const memoryAltPath = path.join(dir, MEMORY_ALT_FILENAME);
  let memoryContent = await readFileIfPresent(memoryPath);
  if (!memoryContent) memoryContent = await readFileIfPresent(memoryAltPath);
  if (memoryContent?.trim()) {
    parts.push(`## ${MEMORY_FILENAME}\n\n${memoryContent.trim()}`);
    hasMemory = true;
    memoryFilesLoaded.push(MEMORY_FILENAME);
  }

  const memoryDir = path.join(dir, MEMORY_DIRNAME);
  try {
    const stat = await fs.stat(memoryDir);
    if (stat.isDirectory()) {
      const today = todayISO();
      const yesterday = yesterdayISO();
      for (const name of [`${today}.md`, `${yesterday}.md`]) {
        const p = path.join(memoryDir, name);
        const text = await readFileIfPresent(p);
        if (text?.trim()) {
          parts.push(`## memory/${name}\n\n${text.trim()}`);
          hasMemory = true;
          memoryFilesLoaded.push(`memory/${name}`);
        }
      }
    }
  } catch {
    // no memory dir
  }

  let content = parts.length > 0 ? parts.join("\n\n---\n\n") : "";
  if (content.length > MAX_BOOTSTRAP_CHARS) {
    content =
      content.slice(0, MAX_BOOTSTRAP_CHARS) +
      "\n\n... [truncated for context limit; use memory_read for more]\n";
    logInfo("workspace: bootstrap truncated", {
      dir,
      maxChars: MAX_BOOTSTRAP_CHARS,
    });
  }
  logDebug("workspace: loadBootstrap", {
    dir,
    hasAgents,
    hasMemory,
    memoryFilesLoaded,
  });
  return { content, hasAgents, hasMemory, memoryFilesLoaded };
}

export interface CompactMemoryResult {
  memoryMdTruncated: boolean;
  memoryMdBefore: number;
  memoryMdAfter: number;
  dailyDeleted: string[];
  dailyKept: number;
}

/**
 * Compact workspace memory: truncate MEMORY.md if over limit (keep tail),
 * remove memory/YYYY-MM-DD.md older than MEMORY_DAYS_TO_KEEP.
 */
export async function compactWorkspaceMemory(
  workspaceDir?: string,
): Promise<CompactMemoryResult> {
  const dir = workspaceDir ?? getDevIssueFixerWorkspacePath();
  const result: CompactMemoryResult = {
    memoryMdTruncated: false,
    memoryMdBefore: 0,
    memoryMdAfter: 0,
    dailyDeleted: [],
    dailyKept: 0,
  };

  const memoryPath = path.join(dir, MEMORY_FILENAME);
  let memoryContent = await readFileIfPresent(memoryPath);
  if (!memoryContent) {
    const alt = path.join(dir, MEMORY_ALT_FILENAME);
    memoryContent = await readFileIfPresent(alt);
  }
  if (memoryContent && memoryContent.length > MAX_MEMORY_MD_CHARS) {
    result.memoryMdBefore = memoryContent.length;
    const keep = memoryContent.slice(-MAX_MEMORY_MD_CHARS);
    const header = `# MEMORY.md (compacted ${new Date().toISOString().slice(0, 10)}; tail kept)\n\n`;
    await fs.mkdir(path.dirname(memoryPath), { recursive: true });
    await fs.writeFile(memoryPath, header + keep, "utf-8");
    result.memoryMdAfter = (header + keep).length;
    result.memoryMdTruncated = true;
    logInfo("workspace: MEMORY.md compacted", {
      before: result.memoryMdBefore,
      after: result.memoryMdAfter,
    });
  }

  const memoryDir = path.join(dir, MEMORY_DIRNAME);
  try {
    const stat = await fs.stat(memoryDir);
    if (!stat.isDirectory()) return result;
    const entries = await fs.readdir(memoryDir, { withFileTypes: true });
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - MEMORY_DAYS_TO_KEEP);
    const cutoffStr = cutoff.toISOString().slice(0, 10);
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith(".md")) continue;
      const dateStr = e.name.slice(0, 10);
      if (dateStr < cutoffStr) {
        const p = path.join(memoryDir, e.name);
        await fs.unlink(p).catch(() => {});
        result.dailyDeleted.push(e.name);
      } else {
        result.dailyKept++;
      }
    }
    if (result.dailyDeleted.length > 0)
      logInfo("workspace: old daily memory removed", {
        deleted: result.dailyDeleted,
        kept: result.dailyKept,
      });
  } catch {
    // no memory dir
  }
  return result;
}

/**
 * Resolve a path relative to workspace. Allows MEMORY.md, memory.md, memory/relpath.
 * Returns null if path would escape workspace.
 */
export function resolveWorkspacePath(workspaceDir: string, relPath: string): string | null {
  const normalized = path.normalize(relPath).replace(/\\/g, "/").replace(/^\.?\//, "");
  const full = path.join(workspaceDir, normalized);
  const resolved = path.resolve(full);
  const workspaceResolved = path.resolve(workspaceDir);
  if (!resolved.startsWith(workspaceResolved)) return null;
  return resolved;
}
