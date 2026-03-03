import type OpenAI from "openai";

/**
 * Tool definitions for the Devbot agent (and chat). File ops, exec, workflow, config, memory.
 */
export function getDevclawToolsDefinition(
  repoPath: string,
  workspacePath?: string,
): OpenAI.Chat.Completions.ChatCompletionTool[] {
  const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
    {
      type: "function",
      function: {
        name: "read_file",
        description:
          "Read the contents of a file in the repo. Path is relative to the repo root. Use when the user asks to read, show, or open a file.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "Relative path to the file from repo root" },
          },
          required: ["path"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "write_file",
        description:
          "Write content to a file in the repo. Path is relative to the repo root. Creates parent dirs if needed. Use when the user asks to create, update, or write a file.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "Relative path from repo root" },
            content: { type: "string", description: "Full file content to write" },
          },
          required: ["path", "content"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "copy_file",
        description:
          "Copy a file from one location to another in the repo. Paths are relative to the repo root. Creates parent dirs for the destination if needed. Use when the user asks to copy, duplicate, or move a file from one path to another.",
        parameters: {
          type: "object",
          properties: {
            pathFrom: { type: "string", description: "Source path relative to repo root" },
            pathTo: { type: "string", description: "Destination path relative to repo root" },
          },
          required: ["pathFrom", "pathTo"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "exec",
        description:
          "Run a shell command in the repo directory. Use for running tests, git status, listing files (ls), searching (grep), or any command the user asks to run. Never run destructive commands on main/master.",
        parameters: {
          type: "object",
          properties: {
            command: {
              type: "string",
              description: "Shell command to run (e.g. npm test, git status, ls -la, grep -r 'foo' .)",
            },
          },
          required: ["command"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "workflow",
        description:
          "Workflow control: discover (fetch issues), list (list runs), get (get run by id), advance (move run to next state). Use list when the user asks for runs or issues; use get when they ask about a specific run.",
        parameters: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: ["discover", "list", "get", "advance"],
              description: "discover: fetch issues; list: list runs; get: get run details; advance: move to next state",
            },
            runId: { type: "string", description: "Run ID (required for get, advance)" },
            nextState: { type: "string", description: "Target state for advance (optional)" },
            limit: { type: "number", description: "Max runs for list (default 50)" },
          },
          required: ["action"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "config_get",
        description:
          "Read current devbot config (repo path, base branch, Jira/GitHub/GitLab settings). Secrets are redacted.",
        parameters: { type: "object", properties: {} },
      },
    },
    {
      type: "function",
      function: {
        name: "config_set",
        description:
          "Update devbot config. Pass a partial config object; it is merged and written. Keys: repoPath, baseBranch, jira, github, gitlab, skillsDirs (array of paths to load skills from).",
        parameters: {
          type: "object",
          properties: {
            config: {
              type: "object",
              description: "Partial config to merge, e.g. { repoPath: \"/path\", baseBranch: \"develop\" }",
            },
          },
          required: ["config"],
        },
      },
    },
  ];

  if (workspacePath) {
    tools.push(
      {
        type: "function",
        function: {
          name: "memory_read",
          description:
            "Read a file from the agent workspace (MEMORY.md, memory.md, or memory/YYYY-MM-DD.md). Path relative to workspace.",
          parameters: {
            type: "object",
            properties: {
              path: { type: "string", description: "Relative path: MEMORY.md or memory/2026-02-27.md" },
            },
            required: ["path"],
          },
        },
      },
      {
        type: "function",
        function: {
          name: "memory_write",
          description:
            "Write to a file in the workspace memory. Use memory/YYYY-MM-DD.md for daily notes. Creates memory/ if needed.",
          parameters: {
            type: "object",
            properties: {
              path: { type: "string", description: "Relative path, e.g. memory/2026-02-27.md" },
              content: { type: "string", description: "Full file content to write" },
            },
            required: ["path", "content"],
          },
        },
      },
    );
  }
  return tools;
}
