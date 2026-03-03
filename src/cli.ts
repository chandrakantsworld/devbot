#!/usr/bin/env node
/**
 * Standalone CLI for devbot. Same actions and JSON output shape as the
 * devbot CLI. UI uses tables and colors when not --json.
 */
import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { execSync } from "node:child_process";
import {
  createDevIssueFixerOrchestrator,
  getDevIssueFixerStorePath,
  getDevIssueFixerWorkspacePath,
  loadDevIssueFixerConfig,
  compactWorkspaceMemory,
  WORKFLOW_STATES,
} from "./index.js";
import { runAgentCycle } from "./runner.js";
import { runChat } from "./chat.js";
import { logInfo } from "./logger.js";
import { renderTable } from "./terminal/table.js";
import { success, error, info, dim } from "./terminal/ansi.js";

function getDevbotVersion(): string {
  try {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const pkgPath = path.join(dir, "..", "package.json");
    const raw = fs.readFileSync(pkgPath, "utf-8");
    const pkg = JSON.parse(raw) as { version?: string };
    return pkg.version ?? "1.0.0";
  } catch {
    return "1.0.0";
  }
}

/** Abbreviate path with ~ for home directory. */
function abbreviatePath(p: string): string {
  const home = process.env.HOME ?? process.env.USERPROFILE ?? "";
  const resolved = path.resolve(p);
  if (home && resolved.startsWith(home + path.sep)) {
    return "~" + path.sep + path.relative(home, resolved);
  }
  return resolved;
}

/** Get current git branch for a directory, or null if not a git repo / error. */
function getGitBranch(dir: string): string | null {
  try {
    const out = execSync("git rev-parse --abbrev-ref HEAD", {
      encoding: "utf8",
      cwd: dir,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out?.trim() || null;
  } catch {
    return null;
  }
}

/** Repo name: from git remote origin, or directory basename. */
function getRepoName(repoPath: string): string {
  try {
    const out = execSync("git remote get-url origin", {
      encoding: "utf8",
      cwd: repoPath,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const url = out?.trim() || "";
    const base = url.replace(/\.git$/i, "").split("/").pop() ?? "";
    if (base) return base;
  } catch {
    // fall through to basename
  }
  return path.basename(path.resolve(repoPath)) || ".";
}

/** Print Codex-style boxed context banner: tool name, directory, repo, branch. */
function printContextBanner(workspacePath: string, repoPath: string): void {
  const version = getDevbotVersion();
  const resolvedWorkspace = path.resolve(workspacePath);
  const resolvedRepo = path.resolve(repoPath);
  const repoName = getRepoName(resolvedRepo);
  const branch = getGitBranch(resolvedRepo);
  const branchStr = branch ?? "(not a git repo)";
  const wsShort = abbreviatePath(resolvedWorkspace);
  const repoShort = abbreviatePath(resolvedRepo);
  const box = {
    tl: "┌",
    tr: "┐",
    bl: "└",
    br: "┘",
    h: "─",
    v: "│",
  };
  const width = Math.min(72, Math.max(56, (process.stdout?.columns ?? 80) - 2));
  const top = box.tl + box.h.repeat(width) + box.tr;
  const bottom = box.bl + box.h.repeat(width) + box.br;
  const pad = (s: string, w: number) => s.length <= w ? s + " ".repeat(w - s.length) : s.slice(0, w - 1) + "…";
  const line = (content: string) => box.v + " " + pad(content, width - 2) + " " + box.v;
  const title = `> _ Devbot (v${version})`;
  const dirLine = `directory: ${wsShort}`;
  const repoLine = `repo: ${repoShort}  (${repoName})   branch: ${branchStr}`;
  process.stdout.write(
    "\n" +
      dim(top) + "\n" +
      box.v + " " + info(title) + " ".repeat(Math.max(0, width - title.length - 2)) + box.v + "\n" +
      dim(line(dirLine)) + "\n" +
      dim(line(repoLine)) + "\n" +
      dim(bottom) + "\n\n",
  );
}

const ACTIONS = ["discover", "list", "get", "advance", "clear", "agent", "memory", "chat"] as const;
type Action = (typeof ACTIONS)[number];

function parseArg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  if (i === -1 || i >= process.argv.length - 1) return undefined;
  return process.argv[i + 1]?.trim();
}

function parseNumber(name: string): number | undefined {
  const v = parseArg(name);
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function isJson(): boolean {
  return process.argv.includes("--json");
}

function out(obj: unknown): void {
  console.log(JSON.stringify(obj, null, 2));
}

function tableWidth(): number {
  return Math.max(60, (process.stdout?.columns ?? 80) - 1);
}

async function main(): Promise<void> {
  const action = process.argv[2]?.trim() as Action | undefined;
  if (!action || !ACTIONS.includes(action)) {
    process.stderr.write(
      `Usage: devbot <action> [options]\n  action: ${ACTIONS.join(", ")}\n  options: --runId <id>  --state <state>  --nextState <state>  --limit <n>  --workspace-dir <path>  --max-cycles <n> (agent)  --json  --no-color\n  memory: use "devbot memory compact" to compact workspace memory.\n  chat: interactive terminal to list runs, get run, run agent, etc.\n`,
    );
    process.exit(1);
  }

  const workspaceDirArg = parseArg("--workspace-dir");
  const workspacePath = workspaceDirArg ? path.resolve(workspaceDirArg) : getDevIssueFixerWorkspacePath();
  const config = await loadDevIssueFixerConfig({
    workspaceDir: workspaceDirArg ? path.resolve(workspaceDirArg) : undefined,
  });
  if (!isJson()) {
    printContextBanner(workspacePath, config.repoPath);
  }

  if (action === "agent") {
    const runId = parseArg("--runId");
    const workspaceDir = workspaceDirArg ? path.resolve(workspaceDirArg) : undefined;
    const maxCyclesRaw = parseNumber("--max-cycles");
    const maxCycles =
      maxCyclesRaw !== undefined ? Math.min(50, Math.max(1, Math.floor(maxCyclesRaw))) : 1;
    logInfo("cli: agent", { runId: runId ?? null, workspaceDir: workspaceDir ?? null, maxCycles });
    const result = await runAgentCycle({
      storePath: getDevIssueFixerStorePath(),
      workspaceDir,
      runId: runId ?? undefined,
      maxCycles,
    });
    if (isJson()) {
      out(result);
    } else {
      if (result.processed) {
        console.log(success("Processed run " + (result.runId ?? "")));
        if (result.nextState) console.log(dim("Next state: " + result.nextState));
        if (result.cycles && result.cycles > 1) console.log(dim("Cycles: " + result.cycles));
      } else {
        console.error(error("Error: " + (result.error ?? "unknown")));
      }
    }
    process.exit(result.error && !result.processed ? 1 : 0);
    return;
  }

  if (action === "chat") {
    const storePath = getDevIssueFixerStorePath();
    const orchestrator = await createDevIssueFixerOrchestrator({
      config,
      storePath,
    });
    const apiKey = process.env.OPENAI_API_KEY?.trim() || undefined;
    await runChat({
      orchestrator,
      config,
      storePath,
      workspaceDir: workspaceDirArg ? path.resolve(workspaceDirArg) : undefined,
      apiKey,
    });
    return;
  }

  if (action === "memory") {
    const sub = process.argv[3]?.trim();
    if (sub === "compact") {
      const result = await compactWorkspaceMemory(workspacePath);
      if (isJson()) {
        out({ ok: true, action: "memory compact", ...result });
      } else {
        if (result.memoryMdTruncated)
          console.log(info("MEMORY.md compacted: " + result.memoryMdBefore + " -> " + result.memoryMdAfter + " chars"));
        if (result.dailyDeleted.length > 0)
          console.log(dim("Removed old daily: " + result.dailyDeleted.join(", ")));
        if (!result.memoryMdTruncated && result.dailyDeleted.length === 0)
          console.log(success("Memory already compact (nothing to do)."));
        else
          console.log(success("Memory compact done."));
      }
      return;
    }
    process.stderr.write("Usage: devbot memory compact [--workspace-dir <path>]\n");
    process.exit(1);
  }

  const storePath = getDevIssueFixerStorePath();
  const orchestrator = await createDevIssueFixerOrchestrator({
    config,
    storePath,
  });

  try {
    logInfo("cli: action", { action, workspaceDir: workspaceDirArg ?? null, storePath });
    if (action === "discover") {
      const { runsCreated, issues } = await orchestrator.discover();
      const payload = {
        ok: true,
        action: "discover",
        runsCreated,
        issuesCount: issues.length,
        issues: issues.map((i) => ({ key: i.key, summary: i.summary, url: i.url })),
      };
      if (isJson()) {
        out(payload);
      } else {
        console.log(success("Discover: " + issues.length + " issue(s), " + runsCreated + " run(s) created."));
        if (issues.length > 0) {
          const tbl = renderTable({
            columns: [
              { key: "key", header: "Key", maxWidth: 24 },
              { key: "summary", header: "Summary", maxWidth: 50 },
            ],
            rows: issues.slice(0, 20).map((i) => ({
              key: i.key,
              summary: (i.summary ?? "").slice(0, 48) + ((i.summary?.length ?? 0) > 48 ? "…" : ""),
            })),
            width: tableWidth(),
          });
          console.log(tbl);
          if (issues.length > 20) console.log(dim("... and " + (issues.length - 20) + " more"));
        }
      }
      return;
    }

    if (action === "list") {
      const stateArg = parseArg("--state");
      const state = stateArg && WORKFLOW_STATES.includes(stateArg as (typeof WORKFLOW_STATES)[number])
        ? (stateArg as (typeof WORKFLOW_STATES)[number])
        : undefined;
      const limitRaw = parseNumber("--limit");
      const limit =
        limitRaw !== undefined ? Math.min(100, Math.max(1, Math.floor(limitRaw))) : 50;
      const runs = await orchestrator.listRuns(state, limit);
      const payload = {
        ok: true,
        action: "list",
        count: runs.length,
        runs: runs.map((r) => ({
          id: r.id,
          issueKey: r.issueKey,
          state: r.state,
          branchName: r.branchName,
          prUrl: r.prUrl,
          updatedAtMs: r.updatedAtMs,
        })),
      };
      if (isJson()) {
        out(payload);
      } else {
        console.log(info("Runs: " + runs.length + (state ? " (state=" + state + ")" : "")));
        if (runs.length > 0) {
          const tbl = renderTable({
            columns: [
              { key: "issueKey", header: "Issue", maxWidth: 20 },
              { key: "state", header: "State", maxWidth: 16 },
              { key: "id", header: "Run ID", maxWidth: 12 },
              { key: "updated", header: "Updated", maxWidth: 12 },
            ],
            rows: runs.map((r) => ({
              issueKey: r.issueKey,
              state: r.state,
              id: r.id.length > 8 ? r.id.slice(0, 8) + "…" : r.id,
              updated: new Date(r.updatedAtMs).toISOString().slice(0, 10),
            })),
            width: tableWidth(),
          });
          console.log(tbl);
        }
      }
      return;
    }

    if (action === "get") {
      const runId = parseArg("--runId");
      if (!runId) {
        if (isJson()) out({ ok: false, action: "get", error: "runId required", runId: "" });
        else console.error(error("runId required"));
        process.exit(1);
      }
      const run = await orchestrator.getRun(runId);
      if (!run) {
        if (isJson()) out({ ok: false, action: "get", error: "Run not found", runId });
        else console.error(error("Run not found: " + runId));
        process.exit(1);
      }
      if (isJson()) {
        out({ ok: true, action: "get", run });
      } else {
        console.log(info("Run " + run.issueKey + " (" + run.state + ")"));
        console.log(dim("  id: " + run.id));
        console.log(dim("  repo: " + run.repoPath));
        if (run.branchName) console.log(dim("  branch: " + run.branchName));
        if (run.prUrl) console.log(dim("  pr: " + run.prUrl));
      }
      return;
    }

    if (action === "advance") {
      const runId = parseArg("--runId");
      if (!runId) {
        if (isJson()) out({ ok: false, action: "advance", error: "runId required", runId: "" });
        else console.error(error("runId required"));
        process.exit(1);
      }
      const run = await orchestrator.getRun(runId);
      if (!run) {
        if (isJson()) out({ ok: false, action: "advance", error: "Run not found", runId });
        else console.error(error("Run not found: " + runId));
        process.exit(1);
      }
      const nextStateArg = parseArg("--nextState");
      const nextState =
        nextStateArg && WORKFLOW_STATES.includes(nextStateArg as (typeof WORKFLOW_STATES)[number])
          ? (nextStateArg as (typeof WORKFLOW_STATES)[number])
          : undefined;
      const targetState =
        nextState ?? orchestrator.getNextState(run);
      if (!targetState) {
        if (isJson()) out({ ok: false, action: "advance", error: `No next state for ${run.state}`, runId, currentState: run.state });
        else console.error(error("No next state for " + run.state));
        process.exit(1);
      }
      const ok = await orchestrator.advance(runId, targetState);
      if (isJson()) {
        out({ ok, action: "advance", runId, fromState: run.state, toState: targetState });
      } else {
        if (ok) console.log(success("Advanced " + run.issueKey + " " + run.state + " -> " + targetState));
        else console.error(error("Advance failed"));
      }
      return;
    }

    if (action === "clear") {
      const runId = parseArg("--runId");
      if (!runId) {
        if (isJson()) out({ ok: false, action: "clear", error: "runId required", runId: "" });
        else console.error(error("runId required"));
        process.exit(1);
      }
      const ok = await orchestrator.deleteRun(runId);
      if (isJson()) {
        out({ ok, action: "clear", runId, message: ok ? "Run removed" : "Run not found" });
      } else {
        if (ok) console.log(success("Run removed: " + (runId.length > 8 ? runId.slice(0, 8) + "…" : runId)));
        else console.error(error("Run not found"));
      }
      return;
    }

    out({ ok: false, error: `Unknown action: ${action}` });
    process.exit(1);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isJson()) out({ ok: false, error: message, action });
    else console.error(error("Error: " + message));
    process.exit(1);
  }
}

main();
