import { createDevIssueFixerOrchestrator } from "./orchestrator.js";
import {
  getDevIssueFixerStorePath,
  getDevIssueFixerWorkspacePath,
  getDevIssueFixerConfigPath,
  loadDevIssueFixerConfig,
} from "./config.js";
import { runDevclawAgent } from "./agent/index.js";
import type { DevclawRunContext } from "./agent/types.js";
import { isTerminal } from "./fsm.js";
import { logInfo, logDebug } from "./logger.js";

function env(key: string): string | undefined {
  return process.env[key]?.trim() || undefined;
}

export interface RunAgentCycleOptions {
  apiKey?: string;
  model?: string;
  baseURL?: string;
  storePath?: string;
  workspaceDir?: string;
  runId?: string;
  /** Max agent cycles for the same run. Default 1. Use >1 to keep advancing through states until DONE/BLOCKED or limit. */
  maxCycles?: number;
}

/**
 * Run one or more agent cycles: pick a run (or use runId), run devbot. If maxCycles > 1, re-run for the same run
 * after each advance until the run is DONE/BLOCKED or maxCycles reached.
 */
export async function runAgentCycle(options: RunAgentCycleOptions = {}): Promise<{
  processed: boolean;
  runId?: string;
  nextState?: string;
  cycles?: number;
  error?: string;
}> {
  const apiKey = options.apiKey ?? env("OPENAI_API_KEY");
  if (!apiKey) {
    return { processed: false, error: "OPENAI_API_KEY required" };
  }

  const storePath = options.storePath ?? getDevIssueFixerStorePath();
  const config = await loadDevIssueFixerConfig({ workspaceDir: options.workspaceDir });
  const sources = [
    config.jira && "jira",
    config.github && "github",
    config.gitlab && "gitlab",
  ].filter(Boolean) as string[];
  logInfo("config loaded", {
    repoPath: config.repoPath,
    baseBranch: config.baseBranch,
    sources,
    storePath,
  });

  const hasSource = !!(config.jira || config.github || config.gitlab);
  if (!hasSource) {
    return {
      processed: false,
      error:
        "No issue source configured. Set JIRA_BASE_URL and JIRA_API_TOKEN (and JIRA_EMAIL, JIRA_JQL), or GITHUB_TOKEN/GITHUB_OWNER/GITHUB_REPO, or GITLAB_* in .env. See .env.example.",
    };
  }

  const orchestrator = await createDevIssueFixerOrchestrator({ config, storePath });

  let run = options.runId ? await orchestrator.getRun(options.runId) : null;
  let discoverResult: { runsCreated: number; issuesCount: number } | undefined;
  if (!run && !options.runId) {
    const runs = await orchestrator.listRuns(undefined, 50);
    logInfo("list runs", { total: runs.length, withRunId: !!options.runId });
    run = runs.find((r) => !isTerminal(r.state)) ?? null;
    // Auto-discover when no run to process
    if (!run) {
      logInfo("no run queued, running discover");
      const disc = await orchestrator.discover();
      discoverResult = { runsCreated: disc.runsCreated, issuesCount: disc.issues.length };
      logInfo("discover done", discoverResult);
      const afterDiscover = await orchestrator.listRuns(undefined, 50);
      run = afterDiscover.find((r) => !isTerminal(r.state)) ?? null;
    }
  }
  if (!run) {
    const hint = discoverResult
      ? ` Discovery returned ${discoverResult.issuesCount} issue(s), runsCreated: ${discoverResult.runsCreated}.`
      : "";
    return {
      processed: false,
      error: `No run to process.${hint} If issues=0, check API credentials and JQL/labels. If runsCreated=0 but issues>0, all those issues already have DONE/BLOCKED runs.`,
    };
  }

  const meta = run.meta ?? {};
  const issueSummary = (meta.issueSummary as string) ?? run.issueKey;
  const issueDescription = (meta.issueDescription as string) ?? "";

  logInfo("run selected", {
    runId: run.id,
    issueKey: run.issueKey,
    state: run.state,
    repoPath: run.repoPath,
  });

  const maxCycles = Math.max(1, Math.min(50, options.maxCycles ?? 1));
  let cycleCount = 0;
  let lastResult: { nextState?: string; error?: string } = {};
  let currentRun = run;

  try {
    while (cycleCount < maxCycles && currentRun && !isTerminal(currentRun.state)) {
      cycleCount++;
      logInfo("agent cycle starting", { cycle: cycleCount, maxCycles, runId: currentRun.id, state: currentRun.state });

      const meta = currentRun.meta ?? {};
      const issueSummary = (meta.issueSummary as string) ?? currentRun.issueKey;
      const issueDescription = (meta.issueDescription as string) ?? "";
      const context: DevclawRunContext = {
        run: currentRun,
        issueSummary,
        issueDescription,
        repoPath: currentRun.repoPath,
        baseBranch: currentRun.baseBranch,
        workspacePath: getDevIssueFixerWorkspacePath(),
        configPath: getDevIssueFixerConfigPath(),
        skillsDirs: config.skillsDirs,
      };

      const result = await runDevclawAgent({
        context,
        orchestrator,
        apiKey,
        model: options.model ?? env("LLM_MODEL"),
        baseURL: options.baseURL ?? env("OPENAI_BASE_URL"),
      });
      lastResult = { nextState: result.nextState, error: result.error };
      logInfo("agent cycle finished", {
        cycle: cycleCount,
        runId: currentRun.id,
        nextState: result.nextState,
        toolCallsCount: result.toolCallsCount,
      });

      if (isTerminal(currentRun.state)) break;
      const updated = await orchestrator.getRun(currentRun.id);
      if (!updated || updated.state === currentRun.state) break;
      currentRun = updated;
    }

    return {
      processed: true,
      runId: run.id,
      nextState: lastResult.nextState,
      cycles: cycleCount,
      error: lastResult.error,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logInfo("agent error", { runId: run.id, cycle: cycleCount, error: message });
    return { processed: false, runId: run.id, cycles: cycleCount, error: message };
  }
}
