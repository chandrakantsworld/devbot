import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { logDebug } from "../logger.js";
import type { DevclawRunContext } from "../agent/types.js";
import type { WorkflowState } from "../types.js";
import type { DevIssueFixerConfig } from "../types.js";
import { resolveWorkspacePath } from "../workspace.js";
import type { DevIssueFixerOrchestrator } from "../orchestrator.js";
import { readConfigFromFile, writeConfigToFile } from "../config.js";

/**
 * Build shell argv for running a command.
 * POSIX: /bin/sh -lc "<command>" (login shell, so .profile is loaded).
 * Windows: cmd.exe /d /s /c "<command>".
 */
function buildShellCommand(command: string): { file: string; args: string[] } {
  const platform = os.platform();
  if (platform === "win32") {
    return { file: "cmd.exe", args: ["/d", "/s", "/c", command] };
  }
  return { file: "/bin/sh", args: ["-lc", command] };
}

function redactConfig(c: DevIssueFixerConfig): DevIssueFixerConfig {
  const out: DevIssueFixerConfig = { ...c };
  if (out.jira && typeof out.jira.apiToken === "string") {
    out.jira = { ...out.jira, apiToken: "(set)" };
  }
  if (out.github && typeof out.github.token === "string") {
    out.github = { ...out.github, token: "(set)" };
  }
  if (out.gitlab && typeof out.gitlab.token === "string") {
    out.gitlab = { ...out.gitlab, token: "(set)" };
  }
  return out;
}

function mergeConfig(
  base: Partial<DevIssueFixerConfig>,
  partial: Record<string, unknown>,
): DevIssueFixerConfig {
  const repoPath =
    typeof partial.repoPath === "string" ? partial.repoPath : (base.repoPath ?? ".");
  const baseBranch =
    typeof partial.baseBranch === "string" ? partial.baseBranch : (base.baseBranch ?? "main");
  const config: DevIssueFixerConfig = {
    repoPath: path.resolve(repoPath),
    baseBranch,
  };
  if (partial.jira != null && typeof partial.jira === "object") {
    config.jira = { ...(base.jira as object), ...(partial.jira as object) } as DevIssueFixerConfig["jira"];
  } else if (base.jira) {
    config.jira = base.jira;
  }
  if (partial.github != null && typeof partial.github === "object") {
    config.github = { ...(base.github as object), ...(partial.github as object) } as DevIssueFixerConfig["github"];
  } else if (base.github) {
    config.github = base.github;
  }
  if (partial.gitlab != null && typeof partial.gitlab === "object") {
    config.gitlab = { ...(base.gitlab as object), ...(partial.gitlab as object) } as DevIssueFixerConfig["gitlab"];
  } else if (base.gitlab) {
    config.gitlab = base.gitlab;
  }
  if (Array.isArray(partial.skillsDirs)) {
    config.skillsDirs = (partial.skillsDirs as unknown[]).filter((s): s is string => typeof s === "string");
  } else if (base.skillsDirs) {
    config.skillsDirs = base.skillsDirs;
  }
  return config;
}

export async function executeDevclawTool(
  name: string,
  args: Record<string, unknown>,
  context: DevclawRunContext,
  orchestrator: DevIssueFixerOrchestrator,
): Promise<string> {
  const repoPath = context.repoPath;
  const workspacePath = context.workspacePath;
  const configPath = context.configPath;
  logDebug("tools: execute", { tool: name, argKeys: Object.keys(args) });

  if (name === "config_get") {
    if (!configPath) return JSON.stringify({ ok: false, error: "Config path not configured" });
    const fromFile = await readConfigFromFile(configPath);
    const base: Partial<DevIssueFixerConfig> = fromFile ?? {
      repoPath: context.repoPath,
      baseBranch: context.baseBranch,
    };
    const config: DevIssueFixerConfig = {
      repoPath: path.resolve(base.repoPath ?? "."),
      baseBranch: base.baseBranch ?? "main",
      ...(base.jira && { jira: base.jira }),
      ...(base.github && { github: base.github }),
      ...(base.gitlab && { gitlab: base.gitlab }),
    };
    return JSON.stringify({ ok: true, config: redactConfig(config) });
  }

  if (name === "config_set") {
    if (!configPath) return JSON.stringify({ ok: false, error: "Config path not configured" });
    const partial = args.config;
    if (partial == null || typeof partial !== "object" || Array.isArray(partial)) {
      return JSON.stringify({ ok: false, error: "config must be an object" });
    }
    const fromFile = await readConfigFromFile(configPath);
    const base: Partial<DevIssueFixerConfig> = fromFile ?? {
      repoPath: context.repoPath,
      baseBranch: context.baseBranch,
    };
    const merged = mergeConfig(base, partial as Record<string, unknown>);
    try {
      await writeConfigToFile(configPath, merged);
      return JSON.stringify({ ok: true, message: "Config updated. Changes apply to future runs." });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return JSON.stringify({ ok: false, error: message });
    }
  }

  if (name === "memory_read") {
    if (!workspacePath) return JSON.stringify({ ok: false, error: "Workspace not configured" });
    const relPath = String(args.path ?? "").trim();
    if (!relPath) return JSON.stringify({ ok: false, error: "path required" });
    const fullPath = resolveWorkspacePath(workspacePath, relPath);
    if (!fullPath) return JSON.stringify({ ok: false, error: "path must be inside workspace" });
    try {
      const content = await fs.readFile(fullPath, "utf-8");
      return JSON.stringify({ ok: true, content, path: relPath });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return JSON.stringify({ ok: false, error: message, path: relPath });
    }
  }

  if (name === "memory_write") {
    if (!workspacePath) return JSON.stringify({ ok: false, error: "Workspace not configured" });
    const relPath = String(args.path ?? "").trim();
    const content = typeof args.content === "string" ? args.content : String(args.content ?? "");
    if (!relPath) return JSON.stringify({ ok: false, error: "path required" });
    const fullPath = resolveWorkspacePath(workspacePath, relPath);
    if (!fullPath) return JSON.stringify({ ok: false, error: "path must be inside workspace" });
    try {
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, content, "utf-8");
      return JSON.stringify({ ok: true, path: relPath });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return JSON.stringify({ ok: false, error: message, path: relPath });
    }
  }

  if (name === "read_file") {
    const relPath = String(args.path ?? "").trim();
    if (!relPath) return JSON.stringify({ ok: false, error: "path required" });
    const fullPath = path.join(repoPath, path.normalize(relPath));
    if (!fullPath.startsWith(path.resolve(repoPath))) {
      return JSON.stringify({ ok: false, error: "path must be inside repo" });
    }
    try {
      const content = await fs.readFile(fullPath, "utf-8");
      return JSON.stringify({ ok: true, content });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return JSON.stringify({ ok: false, error: message });
    }
  }

  if (name === "write_file") {
    const relPath = String(args.path ?? "").trim();
    const content = typeof args.content === "string" ? args.content : String(args.content ?? "");
    if (!relPath) return JSON.stringify({ ok: false, error: "path required" });
    const fullPath = path.join(repoPath, path.normalize(relPath));
    if (!fullPath.startsWith(path.resolve(repoPath))) {
      return JSON.stringify({ ok: false, error: "path must be inside repo" });
    }
    try {
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, content, "utf-8");
      return JSON.stringify({ ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return JSON.stringify({ ok: false, error: message });
    }
  }

  if (name === "copy_file") {
    const pathFrom = String(args.pathFrom ?? "").trim();
    const pathTo = String(args.pathTo ?? "").trim();
    if (!pathFrom) return JSON.stringify({ ok: false, error: "pathFrom required" });
    if (!pathTo) return JSON.stringify({ ok: false, error: "pathTo required" });
    const resolvedRepo = path.resolve(repoPath);
    const fullFrom = path.join(repoPath, path.normalize(pathFrom));
    const fullTo = path.join(repoPath, path.normalize(pathTo));
    if (!fullFrom.startsWith(resolvedRepo)) {
      return JSON.stringify({ ok: false, error: "pathFrom must be inside repo" });
    }
    if (!fullTo.startsWith(resolvedRepo)) {
      return JSON.stringify({ ok: false, error: "pathTo must be inside repo" });
    }
    try {
      await fs.mkdir(path.dirname(fullTo), { recursive: true });
      await fs.copyFile(fullFrom, fullTo);
      return JSON.stringify({ ok: true, pathFrom, pathTo });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return JSON.stringify({ ok: false, error: message, pathFrom, pathTo });
    }
  }

  if (name === "exec") {
    const command = String(args.command ?? "").trim();
    if (!command) return JSON.stringify({ ok: false, error: "command required" });
    const { file, args: shellArgs } = buildShellCommand(command);
    try {
      const result = execFileSync(file, shellArgs, {
        cwd: repoPath,
        encoding: "utf-8",
        maxBuffer: 2 * 1024 * 1024,
        timeout: 120_000,
      });
      return JSON.stringify({ ok: true, stdout: result });
    } catch (err: unknown) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      return JSON.stringify({
        ok: false,
        error: e.message ?? String(err),
        stdout: e.stdout,
        stderr: e.stderr,
      });
    }
  }

  if (name === "workflow") {
    const action = String(args.action ?? "").trim();
    const runId = typeof args.runId === "string" ? args.runId.trim() : context.run.id;
    logDebug("tools: workflow", { action, runId });
    try {
      if (action === "get") {
        const run = await orchestrator.getRun(runId);
        if (!run) return JSON.stringify({ ok: false, error: "Run not found", runId });
        return JSON.stringify({ ok: true, run });
      }
      if (action === "advance") {
        const run = await orchestrator.getRun(runId);
        if (!run) return JSON.stringify({ ok: false, error: "Run not found", runId });
        const nextState = typeof args.nextState === "string" ? args.nextState.trim() : undefined;
        const targetState: WorkflowState | null = (nextState ?? orchestrator.getNextState(run)) as WorkflowState | null;
        if (!targetState) return JSON.stringify({ ok: false, error: `No next state for ${run.state}`, runId });
        const ok = await orchestrator.advance(runId, targetState);
        logDebug("tools: workflow advance", { runId, fromState: run.state, toState: targetState, ok });
        return JSON.stringify({ ok, runId, fromState: run.state, toState: targetState });
      }
      if (action === "list") {
        const limit = typeof args.limit === "number" ? Math.min(100, Math.max(1, args.limit)) : 50;
        const runs = await orchestrator.listRuns(undefined, limit);
        return JSON.stringify({ ok: true, count: runs.length, runs });
      }
      if (action === "discover") {
        const result = await orchestrator.discover();
        return JSON.stringify({
          ok: true,
          runsCreated: result.runsCreated,
          issuesCount: result.issues.length,
          issues: result.issues.map((i) => ({ key: i.key, summary: i.summary, url: i.url })),
        });
      }
      return JSON.stringify({ ok: false, error: `Unknown action: ${action}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return JSON.stringify({ ok: false, error: message });
    }
  }

  return JSON.stringify({ ok: false, error: `Unknown tool: ${name}` });
}
