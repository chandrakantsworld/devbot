/**
 * Load skills from repo/workspace and optional extra dirs. Skills are SKILL.md files
 * under skills/ or .agents/skills/ (one per folder). Injected into chat and agent context.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { logDebug, logInfo } from "./logger.js";

const SKILL_FILENAME = "SKILL.md";
const SKILL_SUBDIRS = ["skills", ".agents/skills"];
/** Max chars for combined skills in context. */
export const MAX_SKILLS_CONTEXT_CHARS = 24_000;

export interface LoadSkillsResult {
  content: string;
  loaded: string[];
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
 * Discover and load all SKILL.md under a root (e.g. root/skills/<name>/SKILL.md and root/.agents/skills/<name>/SKILL.md).
 * Returns map of skill name (folder name) -> content; first occurrence wins if duplicate name.
 */
async function loadSkillsFromRoot(rootDir: string): Promise<Map<string, string>> {
  const byName = new Map<string, string>();
  const resolvedRoot = path.resolve(rootDir);
  for (const subdir of SKILL_SUBDIRS) {
    const dir = path.join(resolvedRoot, subdir);
    try {
      const stat = await fs.stat(dir);
      if (!stat.isDirectory()) continue;
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const e of entries) {
        if (!e.isDirectory()) continue;
        const skillPath = path.join(dir, e.name, SKILL_FILENAME);
        const text = await readFileIfPresent(skillPath);
        if (text?.trim() && !byName.has(e.name)) {
          byName.set(e.name, text.trim());
        }
      }
    } catch {
      // dir missing or not readable
    }
  }
  return byName;
}

/**
 * Load skills from repo path, optional workspace path, and optional extra dirs (config).
 * Order: repo, workspace, then skillsDirs. Later dirs can override same-named skill.
 * Combined content is capped at MAX_SKILLS_CONTEXT_CHARS.
 */
export async function loadSkills(options: {
  repoPath: string;
  workspacePath?: string;
  skillsDirs?: string[];
}): Promise<LoadSkillsResult> {
  const { repoPath, workspacePath, skillsDirs } = options;
  const allByName = new Map<string, string>();

  const roots: Array<{ label: string; path: string }> = [
    { label: "repo", path: path.resolve(repoPath) },
  ];
  if (workspacePath) roots.push({ label: "workspace", path: path.resolve(workspacePath) });
  if (skillsDirs?.length) {
    for (const d of skillsDirs) {
      roots.push({ label: "skillsDir", path: path.resolve(d) });
    }
  }

  for (const { label, path: root } of roots) {
    const map = await loadSkillsFromRoot(root);
    for (const [name, content] of map) {
      allByName.set(name, content);
      logDebug("skills: loaded", { source: label, root, name });
    }
  }

  const loaded = Array.from(allByName.keys()).sort();
  const parts = Array.from(allByName.entries()).map(
    ([name, content]) => `## Skill: ${name}\n\n${content}`,
  );
  let content = parts.length > 0 ? parts.join("\n\n---\n\n") : "";
  if (content.length > MAX_SKILLS_CONTEXT_CHARS) {
    content =
      content.slice(0, MAX_SKILLS_CONTEXT_CHARS) +
      "\n\n... [skills truncated for context limit]\n";
    logInfo("skills: truncated", { maxChars: MAX_SKILLS_CONTEXT_CHARS, loaded: loaded.length });
  }
  if (loaded.length > 0) {
    logInfo("skills: load", { loaded, roots: roots.length });
  }
  return { content, loaded };
}
