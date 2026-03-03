import type OpenAI from "openai";
import { createLLMClient, chatWithTools } from "./llm.js";
import { getDevclawToolsDefinition, executeDevclawTool } from "../tools/index.js";
import type { DevclawRunContext, DevclawAgentResult } from "./types.js";
import type { DevIssueFixerOrchestrator } from "../orchestrator.js";
import { isTerminal } from "../fsm.js";
import { loadWorkspaceBootstrap } from "../workspace.js";
import { loadSkills } from "../skills.js";
import { logInfo, logDebug, logProgress } from "../logger.js";

const DEFAULT_SYSTEM_PROMPT = `You are Devbot, an autonomous agent that fixes issues in a codebase. You work through a workflow:

DISCOVERED → TRIAGED → REPRODUCING → TEST_AUTHORED → FIXING → REVIEW_PENDING → READY_TO_MR → MR_OPENED → DONE

For the current run you will:
1. Use read_file to read relevant code and the issue.
2. Use exec to run tests or commands (e.g. npm test, npm run test, git status).
3. Use write_file to add or change files; use copy_file to copy a file from one path to another (e.g. duplicate or move).
4. When you have completed the work for the current state, you MUST call workflow with action "advance" to move to the next state. Do not stop without advancing when the step is done.

Rules:
- Never commit or push to main/master. Work on a branch (e.g. fix/ISSUE-123).
- Always run the test suite after writing or modifying code (e.g. exec "npm test" or "npm run test"). If any test fails, diagnose and fix the code or the test until all tests pass. Do not call workflow advance while tests are failing; fix failing tests first.
- Run tests to confirm failures before fixing and to confirm fixes after. Only advance when tests pass (or there is no test command).
- When you are done with the step (e.g. triaged, or wrote failing test, or fixed code and all tests pass), call workflow with action "advance".
- Be concise. Prefer multiple small tool calls over one large response.`;

const MAX_TURNS = 40;

function summarizeToolResult(
  tool: string,
  args: Record<string, unknown>,
  result: string,
): Record<string, unknown> {
  try {
    const parsed = JSON.parse(result) as Record<string, unknown>;
    const ok = parsed.ok === true;
    if (tool === "read_file")
      return { ok, path: String(args.path ?? "").slice(0, 80), contentLength: typeof parsed.content === "string" ? parsed.content.length : 0 };
    if (tool === "write_file")
      return { ok, path: String(args.path ?? "").slice(0, 80), error: parsed.error };
    if (tool === "copy_file")
      return { ok, pathFrom: String(args.pathFrom ?? "").slice(0, 50), pathTo: String(args.pathTo ?? "").slice(0, 50), error: parsed.error };
    if (tool === "exec") {
      const stdout = typeof parsed.stdout === "string" ? parsed.stdout.slice(0, 120).replace(/\n/g, " ") : undefined;
      return { ok, command: String(args.command ?? "").slice(0, 60), error: parsed.error, stdoutPreview: stdout };
    }
    if (tool === "workflow" && args.action === "advance")
      return { ok, fromState: parsed.fromState, toState: parsed.toState, error: parsed.error };
    if (tool === "memory_read")
      return { ok, path: String(args.path ?? "").slice(0, 60), contentLength: typeof parsed.content === "string" ? parsed.content.length : 0 };
    if (tool === "memory_write")
      return { ok, path: String(args.path ?? "").slice(0, 60), error: parsed.error };
    return { ok, resultLength: result.length };
  } catch {
    return { resultLength: result.length };
  }
}

export interface RunDevclawAgentParams {
  context: DevclawRunContext;
  orchestrator: DevIssueFixerOrchestrator;
  apiKey: string;
  model?: string;
  baseURL?: string;
  systemPrompt?: string;
}

export async function runDevclawAgent(params: RunDevclawAgentParams): Promise<DevclawAgentResult> {
  const {
    context,
    orchestrator,
    apiKey,
    model,
    baseURL,
    systemPrompt = DEFAULT_SYSTEM_PROMPT,
  } = params;

  const client = createLLMClient({ apiKey, model, baseURL });
  const tools = getDevclawToolsDefinition(context.repoPath, context.workspacePath);

  const run = context.run;
  logInfo("devbot: starting", { runId: run.id, issueKey: run.issueKey, state: run.state });

  let systemContent = systemPrompt;
  if (context.workspacePath) {
    const bootstrap = await loadWorkspaceBootstrap(context.workspacePath);
    if (bootstrap.content) {
      systemContent += `\n\n## Workspace context (AGENTS.md, MEMORY, memory/)\n\n${bootstrap.content}`;
      logInfo("devbot: workspace bootstrap", {
        hasAgents: bootstrap.hasAgents,
        hasMemory: bootstrap.hasMemory,
        memoryFiles: bootstrap.memoryFilesLoaded,
      });
    }
  }

  const skillsResult = await loadSkills({
    repoPath: context.repoPath,
    workspacePath: context.workspacePath,
    skillsDirs: context.skillsDirs,
  });
  if (skillsResult.content) {
    systemContent += `\n\n## Skills (follow when relevant to the task)\n\n${skillsResult.content}`;
    logInfo("devbot: skills loaded", { loaded: skillsResult.loaded });
  }

  const userContent = [
    `Current run: ${run.id}`,
    `Issue key: ${run.issueKey}`,
    `State: ${run.state}`,
    `Repo: ${context.repoPath}`,
    `Base branch: ${context.baseBranch}`,
    ``,
    `Issue summary: ${context.issueSummary}`,
    ``,
    `Issue description:\n${context.issueDescription}`,
    ``,
    `Do the work for state "${run.state}". Use read_file, write_file, copy_file, and exec as needed. After any code change, run tests (e.g. npm test); if tests fail, fix them before advancing. When the step is complete and tests pass, call workflow with action "advance" to move to the next state.`,
  ].join("\n");

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: systemContent },
    { role: "user", content: userContent },
  ];

  let turnCount = 0;
  let lastAdvance: { runId: string; toState: string } | null = null;
  // Mutable so we can update after advance and continue the same session.
  let currentContext = context;

  while (turnCount < MAX_TURNS) {
    turnCount++;
    logDebug("devbot: turn", { turn: turnCount, state: currentContext.run.state });
    const response = await chatWithTools(client, messages, tools, { model });

    const contentPreview =
      response.content != null && response.content.length > 0
        ? response.content.slice(0, 300) + (response.content.length > 300 ? "..." : "")
        : null;
    logDebug("devbot: llm response", {
      turn: turnCount,
      finishReason: response.finishReason,
      contentLength: response.content?.length ?? 0,
      contentPreview: contentPreview ?? undefined,
      toolCallsCount: response.toolCalls.length,
    });

    if (response.toolCalls.length === 0) {
      // If we just advanced state, continue the same session with a follow-up user message instead of exiting.
      if (lastAdvance) {
        const updatedRun = await orchestrator.getRun(currentContext.run.id);
        if (updatedRun && isTerminal(updatedRun.state)) {
          logInfo("devbot: session done (terminal state)", { state: updatedRun.state, turns: turnCount });
          return {
            success: true,
            message: response.content ?? undefined,
            nextState: updatedRun.state,
            toolCallsCount: turnCount,
          };
        }
        if (updatedRun && updatedRun.state !== currentContext.run.state) {
          (currentContext as { run: typeof updatedRun }).run = updatedRun;
          const continueContent = `State is now ${updatedRun.state}. Continue with the work for this state. When the step is complete and tests pass, call workflow with action "advance".`;
          messages.push({ role: "user", content: continueContent });
          logInfo("devbot: continue same session", { state: updatedRun.state, turns: turnCount });
          continue;
        }
      }
      logInfo("devbot: no more tool calls", { turns: turnCount, lastAdvance: lastAdvance?.toState });
      return {
        success: true,
        message: response.content ?? undefined,
        nextState: lastAdvance?.toState,
        toolCallsCount: turnCount,
      };
    }

    for (const t of response.toolCalls) {
      let argsSummary: string;
      try {
        const a = JSON.parse(t.arguments) as Record<string, unknown>;
        if (t.name === "read_file") argsSummary = `path=${String(a.path ?? "").slice(0, 60)}`;
        else if (t.name === "write_file") argsSummary = `path=${String(a.path ?? "").slice(0, 60)} len=${String(a.content ?? "").length}`;
        else if (t.name === "copy_file") argsSummary = `pathFrom=${String(a.pathFrom ?? "").slice(0, 40)} pathTo=${String(a.pathTo ?? "").slice(0, 40)}`;
        else if (t.name === "exec") argsSummary = `command=${String(a.command ?? "").slice(0, 80)}`;
        else if (t.name === "workflow") argsSummary = `action=${a.action}${a.nextState ? ` nextState=${a.nextState}` : ""}`;
        else if (t.name === "memory_read") argsSummary = `path=${String(a.path ?? "").slice(0, 60)}`;
        else if (t.name === "memory_write") argsSummary = `path=${String(a.path ?? "").slice(0, 60)} len=${String(a.content ?? "").length}`;
        else argsSummary = t.arguments?.slice(0, 100) ?? "";
      } catch {
        argsSummary = t.arguments?.slice(0, 100) ?? "";
      }
      logDebug("devbot: tool_call", { tool: t.name, args: argsSummary });
      logProgress(turnCount, currentContext.run.state, t.name, argsSummary);
    }

    messages.push({
      role: "assistant",
      content: response.content ?? null,
      tool_calls: response.toolCalls.map((t) => ({
        id: t.id,
        type: "function" as const,
        function: { name: t.name, arguments: t.arguments },
      })),
    });

    for (const tc of response.toolCalls) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tc.arguments) as Record<string, unknown>;
      } catch {
        args = {};
      }
      const result = await executeDevclawTool(tc.name, args, currentContext, orchestrator);
      const resultSummary = summarizeToolResult(tc.name, args, result);
      logDebug("devbot: tool_result", { tool: tc.name, ...resultSummary });

      if (tc.name === "workflow" && args.action === "advance") {
        try {
          const parsed = JSON.parse(result) as { ok?: boolean; toState?: string; runId?: string };
          if (parsed.ok && parsed.toState) {
            lastAdvance = { runId: parsed.runId ?? currentContext.run.id, toState: parsed.toState };
            logInfo("devbot: state advanced", { fromState: currentContext.run.state, toState: parsed.toState });
          }
        } catch {
          // ignore
        }
      }

      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: result.length > 32_000 ? result.slice(0, 32_000) + "\n...[truncated]" : result,
      });
    }
  }

  logInfo("devbot: max turns reached", { turns: turnCount, lastAdvance: lastAdvance?.toState });
  return {
    success: true,
    nextState: lastAdvance?.toState,
    message: "Max turns reached",
    toolCallsCount: turnCount,
  };
}
