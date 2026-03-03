/**
 * Interactive terminal chat for devbot. Commands or natural-language messages;
 * messages are answered by an LLM with context (runs, config, memory).
 */
import readline from "node:readline";
import path from "node:path";
import { select } from "@inquirer/prompts";
import type { DevIssueFixerOrchestrator } from "./orchestrator.js";
import type { DevIssueFixerConfig } from "./types.js";
import { WORKFLOW_STATES } from "./types.js";
import type { WorkflowState } from "./types.js";
import { runAgentCycle } from "./runner.js";
import { getDevIssueFixerWorkspacePath, getDevIssueFixerConfigPath } from "./config.js";
import { loadWorkspaceBootstrap } from "./workspace.js";
import { loadSkills } from "./skills.js";
import { createLLMClient, chatWithTools } from "./agent/llm.js";
import { getDevclawToolsDefinition, executeDevclawTool } from "./tools/index.js";
import type { DevclawRunContext } from "./agent/types.js";
import { renderTable } from "./terminal/table.js";
import { success, error, info, dim } from "./terminal/ansi.js";

/**
 * Slash commands with descriptions (cmd + description for suggestions and Tab completion).
 */
const SLASH_COMMANDS: Array<{ cmd: string; description: string }> = [
  { cmd: "help", description: "Show this command list" },
  { cmd: "list [state]", description: "List runs (optional: DISCOVERED, TRIAGED, ...)" },
  { cmd: "get <runId>", description: "Show run details" },
  { cmd: "clear <runId>", description: "Remove a run (issue can be re-discovered)" },
  { cmd: "config", description: "Show repo, branch, sources" },
  { cmd: "skills", description: "List loaded skills (repo/workspace/skillsDirs)" },
  { cmd: "discover", description: "Fetch issues and create runs" },
  { cmd: "agent [runId]", description: "Run one agent cycle (optional runId)" },
  { cmd: "memory", description: "Show workspace memory info / compact" },
  { cmd: "quit", description: "Exit chat" },
];

/** Completion words for Tab (first token of each slash command, no duplicates). */
const SLASH_COMPLETIONS = [...new Set(SLASH_COMMANDS.map((c) => c.cmd.split(/\s+/)[0]))].sort();

/** Format one suggestion line as completion-cli style: cmd[description]. */
function formatSuggestionLine(cmd: string, description: string): string {
  return `${cmd}[${description}]`;
}


export interface ChatOptions {
  orchestrator: DevIssueFixerOrchestrator;
  config: DevIssueFixerConfig;
  storePath: string;
  workspaceDir?: string;
  apiKey?: string;
}

function tableWidth(): number {
  return Math.max(60, (process.stdout?.columns ?? 80) - 1);
}

function writeOut(line: string): void {
  process.stdout.write(line + "\n");
}

const MAX_HISTORY_MESSAGES = 20;

export function runChat(options: ChatOptions): Promise<void> {
  const { orchestrator, config, workspaceDir, storePath, apiKey } = options;
  /** Completer: suggest slash commands when line starts with / and user presses Tab. */
  function slashCompleter(line: string): [string[], string] {
    const trimmed = line.trim();
    if (!trimmed.startsWith("/")) return [[], trimmed];
    const afterSlash = trimmed.slice(1).trimStart();
    const word = afterSlash.split(/\s+/)[0] ?? "";
    const partial = word.toLowerCase();
    const hits = SLASH_COMPLETIONS.filter((c) => c.toLowerCase().startsWith(partial));
    return [hits.length ? hits : SLASH_COMPLETIONS, word];
  }

  /** Show Codex-style select list (arrow keys, highlight, no Tab required). */
  async function showListAndPromptForSelection(next: () => void): Promise<void> {
    const choices = SLASH_COMMANDS.map((entry) => {
      const cmdName = entry.cmd.split(/\s+/)[0] ?? entry.cmd;
      return {
        name: "/" + entry.cmd,
        value: cmdName,
        description: entry.description,
      };
    });
    try {
      const selected = await select({
        message: "",
        choices,
        theme: {
          indexMode: "hidden" as const,
          style: {
            keysHelpTip: () => undefined,
          },
        },
      });
      if (selected) {
        handleLine(selected, next);
      } else {
        next();
      }
    } catch {
      next();
    }
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    completer: slashCompleter,
  });
  const conversationHistory: Array<{ role: "user" | "assistant"; content: string }> = [];

  async function buildContext(): Promise<string> {
    const runs = await orchestrator.listRuns(undefined, 30);
    const sources = [
      config.jira && "jira",
      config.github && "github",
      config.gitlab && "gitlab",
    ].filter(Boolean);
    let ctx = `Repo: ${config.repoPath}, baseBranch: ${config.baseBranch}, sources: ${sources.join(", ") || "none"}.\n`;
    ctx += `Runs: ${runs.length} total.\n`;
    if (runs.length > 0) {
      ctx += runs.slice(0, 15).map((r) => `  - ${r.issueKey} state=${r.state} id=${r.id}`).join("\n");
      if (runs.length > 15) ctx += `\n  ... and ${runs.length - 15} more.`;
    }
    const wsDir = workspaceDir ?? getDevIssueFixerWorkspacePath();
    if (wsDir) {
      const bootstrap = await loadWorkspaceBootstrap(path.resolve(wsDir));
      ctx += `\nWorkspace: ${path.resolve(wsDir)}; AGENTS.md=${bootstrap.hasAgents}; MEMORY=${bootstrap.hasMemory}; daily files: ${bootstrap.memoryFilesLoaded.join(", ") || "none"}.`;
    }
    const skillsResult = await loadSkills({
      repoPath: config.repoPath,
      workspacePath: wsDir ? path.resolve(wsDir) : undefined,
      skillsDirs: config.skillsDirs,
    });
    if (skillsResult.content) {
      ctx += `\n\n## Skills (follow when relevant to the user request)\n\n${skillsResult.content}`;
    }
    return ctx;
  }

  function prompt(): void {
    rl.question(dim("devbot> "), (line) => handleLine(line.trim(), prompt));
  }

  async function handleLine(line: string, next: () => void): Promise<void> {
    if (!line) {
      next();
      return;
    }
    // Allow /command or / command; strip leading / so /list and list both work
    const inputLine = line.startsWith("/") ? line.slice(1).trim() : line;
    const parts = inputLine ? inputLine.split(/\s+/) : [];
    const cmd = parts[0]?.toLowerCase() ?? "";
    const arg1 = parts[1];

    try {
      // Show Codex-style list (arrow keys + highlight) when user types / or help or ?
      if (line === "/" || line === "/ " || cmd === "help" || cmd === "?") {
        await showListAndPromptForSelection(next);
        return;
      }

      if (cmd === "quit" || cmd === "exit") {
        rl.close();
        writeOut(dim("Bye."));
        return;
      }

      if (cmd === "list" || cmd === "runs") {
        const stateArg = arg1 && WORKFLOW_STATES.includes(arg1 as WorkflowState) ? (arg1 as WorkflowState) : undefined;
        const runs = await orchestrator.listRuns(stateArg, 50);
        writeOut(info("Runs: " + runs.length + (stateArg ? " (state=" + stateArg + ")" : "")));
        if (runs.length > 0) {
          const tbl = renderTable({
            columns: [
              { key: "issueKey", header: "Issue", maxWidth: 20 },
              { key: "state", header: "State", maxWidth: 16 },
              { key: "id", header: "Run ID", maxWidth: 14 },
              { key: "updated", header: "Updated", maxWidth: 12 },
            ],
            rows: runs.map((r) => ({
              issueKey: r.issueKey,
              state: r.state,
              id: r.id.length > 10 ? r.id.slice(0, 10) + "…" : r.id,
              updated: new Date(r.updatedAtMs).toISOString().slice(0, 10),
            })),
            width: tableWidth(),
          });
          writeOut(tbl);
        }
        next();
        return;
      }

      if (cmd === "get") {
        if (!arg1) {
          writeOut(error("Usage: get <runId>"));
          next();
          return;
        }
        const run = await orchestrator.getRun(arg1);
        if (!run) {
          writeOut(error("Run not found: " + arg1));
          next();
          return;
        }
        writeOut(info("Run " + run.issueKey + " (" + run.state + ")"));
        writeOut(dim("  id: " + run.id));
        writeOut(dim("  repo: " + run.repoPath));
        if (run.branchName) writeOut(dim("  branch: " + run.branchName));
        if (run.prUrl) writeOut(dim("  pr: " + run.prUrl));
        const meta = run.meta ?? {};
        if (meta.issueSummary) writeOut(dim("  summary: " + String(meta.issueSummary).slice(0, 80) + "..."));
        next();
        return;
      }

      if (cmd === "clear") {
        if (!arg1) {
          writeOut(error("Usage: clear <runId>"));
          next();
          return;
        }
        const ok = await orchestrator.deleteRun(arg1);
        if (ok) {
          writeOut(success("Run removed: " + (arg1.length > 10 ? arg1.slice(0, 10) + "…" : arg1)));
        } else {
          writeOut(error("Run not found: " + arg1));
        }
        next();
        return;
      }

      if (cmd === "config") {
        const sources = [
          config.jira && "jira",
          config.github && "github",
          config.gitlab && "gitlab",
        ].filter(Boolean);
        writeOut(info("Config"));
        writeOut(dim("  repo: " + config.repoPath));
        writeOut(dim("  baseBranch: " + config.baseBranch));
        writeOut(dim("  sources: " + (sources.length ? sources.join(", ") : "none")));
        writeOut(dim("  storePath: " + storePath));
        writeOut(dim("  workspaceDir: " + (workspaceDir ?? getDevIssueFixerWorkspacePath() ?? "(default)")));
        if (config.skillsDirs?.length) {
          writeOut(dim("  skillsDirs: " + config.skillsDirs.join(", ")));
        }
        next();
        return;
      }

      if (cmd === "skills") {
        const wsDir = workspaceDir ?? getDevIssueFixerWorkspacePath();
        const skillsResult = await loadSkills({
          repoPath: config.repoPath,
          workspacePath: wsDir ? path.resolve(wsDir) : undefined,
          skillsDirs: config.skillsDirs,
        });
        writeOut(info("Skills loaded: " + skillsResult.loaded.length));
        if (skillsResult.loaded.length > 0) {
          skillsResult.loaded.forEach((name) => writeOut(dim("  - " + name)));
          writeOut(dim("  (From repo, workspace, or config skillsDirs. Add SKILL.md under skills/ or .agents/skills/.)"));
        } else {
          writeOut(dim("  None. Put SKILL.md in repo/skills/<name>/ or workspace .agents/skills/<name>/, or set config skillsDirs."));
        }
        next();
        return;
      }

      if (cmd === "discover") {
        writeOut(info("Discovering issues..."));
        const result = await orchestrator.discover();
        writeOut(success("Discover: " + result.issues.length + " issue(s), " + result.runsCreated + " run(s) created."));
        if (result.issues.length > 0) {
          result.issues.slice(0, 10).forEach((i) => writeOut(dim("  " + i.key + " " + (i.summary ?? "").slice(0, 50) + "…")));
          if (result.issues.length > 10) writeOut(dim("  ... and " + (result.issues.length - 10) + " more"));
        }
        next();
        return;
      }

      if (cmd === "agent") {
        const runId = arg1 || undefined;
        if (!apiKey) {
          writeOut(error("OPENAI_API_KEY not set. Set it in .env or pass into chat."));
          next();
          return;
        }
        writeOut(info("Running agent" + (runId ? " for run " + runId.slice(0, 8) + "…" : "") + "..."));
        const result = await runAgentCycle({
          storePath,
          workspaceDir: workspaceDir ? path.resolve(workspaceDir) : undefined,
          runId,
          maxCycles: 1,
          apiKey,
        });
        if (result.processed) {
          writeOut(success("Processed run " + (result.runId ?? "")));
          if (result.nextState) writeOut(dim("Next state: " + result.nextState));
        } else {
          writeOut(error("Error: " + (result.error ?? "unknown")));
        }
        next();
        return;
      }

      if (cmd === "memory") {
        const wsDir = workspaceDir ?? getDevIssueFixerWorkspacePath();
        if (!wsDir) {
          writeOut(dim("No workspace dir (set --workspace-dir or DEV_ISSUE_FIXER_WORKSPACE)."));
          next();
          return;
        }
        const resolved = path.resolve(wsDir);
        const bootstrap = await loadWorkspaceBootstrap(resolved);
        writeOut(info("Workspace memory"));
        writeOut(dim("  path: " + resolved));
        writeOut(dim("  AGENTS.md: " + (bootstrap.hasAgents ? "yes" : "no")));
        writeOut(dim("  MEMORY: " + (bootstrap.hasMemory ? "yes" : "no")));
        writeOut(dim("  daily files loaded: " + (bootstrap.memoryFilesLoaded.length ? bootstrap.memoryFilesLoaded.join(", ") : "none")));
        writeOut(dim("  To compact: devbot memory compact --workspace-dir \"" + resolved + "\""));
        next();
        return;
      }

      // Natural-language message: use LLM with tools so it can perform file ops, exec, workflow, etc.
      if (!apiKey) {
        writeOut(error("OPENAI_API_KEY not set. Set it in .env to get answers and tool use (commands still work)."));
        next();
        return;
      }
      writeOut(dim("…"));
      const wsPath = workspaceDir ? path.resolve(workspaceDir) : getDevIssueFixerWorkspacePath();
      const stubRun = {
        id: "",
        issueKey: "",
        state: "DISCOVERED" as const,
        repoPath: config.repoPath,
        baseBranch: config.baseBranch,
        createdAtMs: 0,
        updatedAtMs: 0,
      };
      const toolContext: DevclawRunContext = {
        run: stubRun,
        issueSummary: "",
        issueDescription: "",
        repoPath: config.repoPath,
        baseBranch: config.baseBranch,
        workspacePath: wsPath ?? undefined,
        configPath: getDevIssueFixerConfigPath(),
      };
      const tools = getDevclawToolsDefinition(config.repoPath, wsPath ?? undefined);
      const contextBlurb = await buildContext();
      const systemContent =
        `You are a helpful assistant for devbot in an interactive terminal. When the user asks to read a file, run a command, list runs, get config, or do any operation, use the appropriate tool and then summarize the result. You have tools: read_file, write_file, copy_file (copy from path to path), exec, workflow (list/get/discover/advance), config_get, config_set, and optionally memory_read/memory_write. Use them to perform the requested action; then reply concisely with what you did and the relevant output. Repo: ${config.repoPath}. Context:\n${contextBlurb}`;
      conversationHistory.push({ role: "user", content: line });
      type MessageParam =
        | { role: "system"; content: string }
        | { role: "user"; content: string }
        | { role: "assistant"; content: string | null; tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }> }
        | { role: "tool"; tool_call_id: string; content: string };
      let messages: MessageParam[] = [
        { role: "system", content: systemContent },
        ...conversationHistory.map((m) => ({ role: m.role, content: m.content })),
      ];
      const client = createLLMClient({ apiKey });
      const maxToolRounds = 10;
      let finalContent: string | null = null;
      for (let round = 0; round < maxToolRounds; round++) {
        const response = await chatWithTools(client, messages, tools);
        if (response.toolCalls.length === 0) {
          finalContent = response.content;
          break;
        }
        const assistantMsg: MessageParam = {
          role: "assistant",
          content: response.content ?? null,
          tool_calls: response.toolCalls.map((t) => ({
            id: t.id,
            type: "function" as const,
            function: { name: t.name, arguments: t.arguments },
          })),
        };
        messages = [...messages, assistantMsg];
        for (const tc of response.toolCalls) {
          let args: Record<string, unknown> = {};
          try {
            args = JSON.parse(tc.arguments) as Record<string, unknown>;
          } catch {
            args = {};
          }
          const result = await executeDevclawTool(tc.name, args, toolContext, orchestrator);
          messages.push({ role: "tool", tool_call_id: tc.id, content: result });
        }
      }
      if (finalContent) {
        conversationHistory.push({ role: "assistant", content: finalContent });
        if (conversationHistory.length > MAX_HISTORY_MESSAGES) {
          conversationHistory.splice(0, conversationHistory.length - MAX_HISTORY_MESSAGES);
        }
        writeOut(info(finalContent));
      } else {
        writeOut(error("No final response from model."));
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      writeOut(error("Error: " + message));
    }
    next();
  }

  writeOut("");
  writeOut(info("devbot chat — commands or ask anything"));
  writeOut(dim("  Type ") + info("/") + dim(" or ") + info("help") + dim(" for command list, then select by number or type the command."));
  writeOut("");
  prompt();
  return new Promise((resolve) => {
    rl.on("close", () => resolve());
  });
}
