import { randomUUID } from "node:crypto";
import { loadDevIssueFixerConfig } from "./config.js";
import { isTerminal } from "./fsm.js";
import { createDevIssueFixerStore } from "./store.js";
import { fetchIssues } from "./sources/index.js";
import { logInfo } from "./logger.js";
import type { DevIssueFixerConfig } from "./types.js";
import type { Issue, ResolverRun, WorkflowState } from "./types.js";

export interface DevIssueFixerOrchestratorOptions {
  config?: DevIssueFixerConfig;
  workspaceDir?: string;
  storePath?: string;
}

export async function createDevIssueFixerOrchestrator(
  options: DevIssueFixerOrchestratorOptions = {},
): Promise<DevIssueFixerOrchestrator> {
  const config = options.config ?? (await loadDevIssueFixerConfig({ workspaceDir: options.workspaceDir }));
  const store = await createDevIssueFixerStore(options.storePath);
  return new DevIssueFixerOrchestrator(config, store);
}

export class DevIssueFixerOrchestrator {
  constructor(
    private readonly config: DevIssueFixerConfig,
    private readonly store: Awaited<ReturnType<typeof createDevIssueFixerStore>>,
  ) {}

  async discover(): Promise<{ runsCreated: number; issues: Issue[] }> {
    logInfo("discover: fetching issues from sources");
    const issues = await fetchIssues(this.config);
    logInfo("discover: fetched issues", { count: issues.length, keys: issues.slice(0, 10).map((i) => i.key) });
    let runsCreated = 0;
    for (const issue of issues) {
      const existing = await this.store.getRunByIssue(issue.key);
      if (existing && !isTerminal(existing.state)) continue;
      if (existing?.state === "DONE") continue;
      await this.store.createRun({
        id: randomUUID(),
        issueKey: issue.key,
        state: "DISCOVERED",
        repoPath: this.config.repoPath,
        baseBranch: this.config.baseBranch,
        meta: {
          issueSummary: issue.summary,
          issueDescription: issue.description,
        },
      });
      runsCreated++;
    }
    logInfo("discover: runs created", { runsCreated, issuesCount: issues.length });
    return { runsCreated, issues };
  }

  async advance(runId: string, nextState: WorkflowState, meta?: Record<string, unknown>): Promise<boolean> {
    return this.store.updateState(runId, nextState, undefined, meta);
  }

  getNextState(run: ResolverRun): WorkflowState | null {
    const order: WorkflowState[] = [
      "DISCOVERED",
      "TRIAGED",
      "REPRODUCING",
      "TEST_AUTHORED",
      "FIXING",
      "REVIEW_PENDING",
      "READY_TO_MR",
      "MR_OPENED",
      "DONE",
    ];
    const i = order.indexOf(run.state);
    if (i < 0 || i >= order.length - 1) return null;
    return order[i + 1];
  }

  async listRuns(state?: WorkflowState, limit?: number): Promise<ResolverRun[]> {
    return this.store.listRuns(state, limit);
  }

  async getRun(id: string): Promise<ResolverRun | null> {
    return this.store.getRun(id);
  }

  async getRunByIssue(issueKey: string): Promise<ResolverRun | null> {
    return this.store.getRunByIssue(issueKey);
  }

  /** Remove a run by id. Returns true if the run existed and was deleted. */
  async deleteRun(runId: string): Promise<boolean> {
    return this.store.deleteRun(runId);
  }
}
