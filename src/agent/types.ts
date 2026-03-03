import type { ResolverRun } from "../types.js";

export interface DevclawRunContext {
  run: ResolverRun;
  issueSummary: string;
  issueDescription: string;
  repoPath: string;
  baseBranch: string;
  /** Workspace dir for AGENTS.md, MEMORY.md, memory/*.md. */
  workspacePath?: string;
  /** Path to config.json so the agent can read/update config. */
  configPath?: string;
  /** Extra directories to load skills from (dynamic skills). */
  skillsDirs?: string[];
}

export interface DevclawAgentResult {
  success: boolean;
  nextState?: string;
  error?: string;
  message?: string;
  toolCallsCount?: number;
}

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}
