import fs from "node:fs/promises";
import path from "node:path";
import { getDevIssueFixerStorePath } from "./config.js";
import { canTransition } from "./fsm.js";
import { logInfo, logDebug } from "./logger.js";
import type { ResolverRun, WorkflowState } from "./types.js";

export async function createDevIssueFixerStore(storePath?: string): Promise<DevIssueFixerStore> {
  const pathToUse = storePath ?? getDevIssueFixerStorePath();
  logDebug("store: create", { storePath: pathToUse });
  return new DevIssueFixerStore(pathToUse);
}

export class DevIssueFixerStore {
  constructor(private readonly filePath: string) {}

  private async ensureDir(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
  }

  private async readRuns(): Promise<ResolverRun[]> {
    await this.ensureDir();
    try {
      const raw = await fs.readFile(this.filePath, "utf-8");
      const parsed = JSON.parse(raw) as unknown;
      const runs = Array.isArray(parsed) ? (parsed as ResolverRun[]) : [];
      logDebug("store: readRuns", { path: this.filePath, count: runs.length });
      return runs;
    } catch {
      logDebug("store: readRuns", { path: this.filePath, count: 0, empty: true });
      return [];
    }
  }

  private async writeRuns(runs: ResolverRun[]): Promise<void> {
    await this.ensureDir();
    await fs.writeFile(this.filePath, JSON.stringify(runs, null, 2), "utf-8");
    logDebug("store: writeRuns", { path: this.filePath, count: runs.length });
  }

  async createRun(run: Omit<ResolverRun, "createdAtMs" | "updatedAtMs">): Promise<ResolverRun> {
    const now = Date.now();
    const full: ResolverRun = {
      ...run,
      createdAtMs: now,
      updatedAtMs: now,
    };
    const runs = await this.readRuns();
    runs.push(full);
    await this.writeRuns(runs);
    logInfo("store: createRun", { id: full.id, issueKey: full.issueKey, state: full.state });
    return full;
  }

  async getRun(id: string): Promise<ResolverRun | null> {
    const runs = await this.readRuns();
    const found = runs.find((r) => r.id === id) ?? null;
    logDebug("store: getRun", { id, found: !!found, state: found?.state });
    return found;
  }

  async getRunByIssue(issueKey: string): Promise<ResolverRun | null> {
    const runs = await this.readRuns();
    const byIssue = runs.filter((r) => r.issueKey === issueKey).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    const found = byIssue[0] ?? null;
    logDebug("store: getRunByIssue", { issueKey, found: !!found, state: found?.state });
    return found;
  }

  async updateState(
    id: string,
    newState: WorkflowState,
    error?: string,
    meta?: Record<string, unknown>,
  ): Promise<boolean> {
    const runs = await this.readRuns();
    const idx = runs.findIndex((r) => r.id === id);
    if (idx < 0) {
      logInfo("store: updateState", { id, newState, ok: false, reason: "run not found" });
      return false;
    }
    const run = runs[idx];
    if (!canTransition(run.state, newState)) {
      logInfo("store: updateState", { id, fromState: run.state, newState, ok: false, reason: "invalid transition" });
      return false;
    }
    const now = Date.now();
    runs[idx] = {
      ...run,
      state: newState,
      updatedAtMs: now,
      error: error ?? run.error,
      meta: meta ?? run.meta,
      branchName: (meta?.branchName as string) ?? run.branchName,
      prUrl: (meta?.prUrl as string) ?? run.prUrl,
    };
    await this.writeRuns(runs);
    logInfo("store: updateState", { id, fromState: run.state, toState: newState, ok: true });
    return true;
  }

  async listRuns(state?: WorkflowState, limit = 50): Promise<ResolverRun[]> {
    let runs = await this.readRuns();
    runs = runs.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    if (state) runs = runs.filter((r) => r.state === state);
    const out = runs.slice(0, limit);
    logDebug("store: listRuns", { state: state ?? "all", limit, count: out.length });
    return out;
  }

  /** Remove a run by id. Returns true if the run existed and was deleted. */
  async deleteRun(id: string): Promise<boolean> {
    const runs = await this.readRuns();
    const idx = runs.findIndex((r) => r.id === id);
    if (idx < 0) {
      logInfo("store: deleteRun", { id, ok: false, reason: "not found" });
      return false;
    }
    const removed = runs[idx];
    runs.splice(idx, 1);
    await this.writeRuns(runs);
    logInfo("store: deleteRun", { id, issueKey: removed.issueKey, state: removed.state, ok: true });
    return true;
  }
}
