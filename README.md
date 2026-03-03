# devbot

Issue resolution workflow runtime: discover issues from Jira/GitHub, track runs through states (DISCOVERED → TRIAGED → … → MR_OPENED → DONE | BLOCKED), and advance state as work completes. Runs as a **standalone CLI** (devbot) or as a **library**.

## Features

- **Dev workflow** — End-to-end workflow from issue discovery to MR: discover issues (Jira/GitHub/GitLab), triage, reproduce, author tests, fix, review, open MR, and mark done or blocked. State is tracked per run; advance states as you complete each step.
- **Standalone CLI** — Run `devbot discover`, `list`, `get`, `advance`, `agent`, `chat` from the terminal with optional `--json` and `--workspace-dir`. Codex-style banner (workspace, repo, branch) and slash-command list with arrow-key selection in chat.
- **Interactive chat** — `devbot chat` for a terminal UI: list runs, get run details, run the agent, show config/skills/memory. Type `/` or `help` for a selectable command list.
- **LLM agent** — One-cycle or multi-cycle agent with tools: read/write/copy files, exec commands, workflow (discover/list/advance), config get/set, optional memory read/write. Uses workspace (AGENTS.md, MEMORY.md, memory/*.md) and skills (SKILL.md) for context.
- **Library API** — Use `createDevIssueFixerOrchestrator`, `loadDevIssueFixerConfig`, and store APIs from Node; same behavior as the devbot CLI.

## Install

```bash
npm install devbot
```

## Standalone CLI

Same actions and JSON output as the agent tool so behavior is identical.

```bash
# Discover issues and create runs (uses env: JIRA_* / GITHUB_* / GITLAB_*, REPO_PATH, BASE_BRANCH)
npx devbot discover

# List runs (optional: --state, --limit, --workspace-dir)
npx devbot list
npx devbot list --state TRIAGED --limit 20

# Get one run
npx devbot get --runId <id>

# Advance run to next state (optional: --nextState)
npx devbot advance --runId <id>
npx devbot advance --runId <id> --nextState TRIAGED

# Clear (remove) a run by runId so the issue can be re-discovered
npx devbot clear --runId <id>

# Compact workspace memory (truncate MEMORY.md if over limit, remove old memory/YYYY-MM-DD.md)
npx devbot memory compact

# Run Devbot agent (LLM). One continuous session until DONE/BLOCKED
npx devbot agent
npx devbot agent --runId <id>
# Optional: --max-cycles N to run N sessions for the same run (each session restarts context)
npx devbot agent --max-cycles 3

# Interactive chat in terminal: list runs, get run details, run agent, config, memory (type help inside)
npx devbot chat
npx devbot chat --workspace-dir /path/to/repo
```

**Output:** By default the CLI prints human-friendly tables and messages. Use `--json` for machine-readable JSON. Use `--no-color` to disable ANSI colors.

**Run without npx:**

- **From this repo (after `pnpm build`):**  
  `pnpm run devbot -- discover` or `pnpm start -- chat` or `node dist/cli.js discover`
- **Global install (from repo):** `npm install -g .` then run `devbot` from any directory.
- **Global install (from npm, when published):** `npm install -g devbot` then run `devbot`.
- **In a project that depends on devbot:** after `npm install devbot`, run `./node_modules/.bin/devbot discover` or add a script `"devbot": "devbot"` and use `npm run devbot -- chat`.

## Library usage

```ts
import {
  createDevIssueFixerOrchestrator,
  loadDevIssueFixerConfig,
  getDevIssueFixerStorePath,
} from "devbot";

// Config: from file (~/.devbot/config.json) then env overrides; or pass options
const config = await loadDevIssueFixerConfig({ workspaceDir: process.cwd() });
const storePath = getDevIssueFixerStorePath(); // or pass custom path
const orch = await createDevIssueFixerOrchestrator({ config, storePath });

const { runsCreated, issues } = await orch.discover();
const runs = await orch.listRuns(undefined, 50);
const run = await orch.getRun(runId);
await orch.advance(runId, "TRIAGED");
```

## Config (file + env)

Config can be stored in a file and/or environment variables. File path: `~/.devbot/config.json` (or `DEV_ISSUE_FIXER_STATE_DIR`/`config.json`). **Env vars override file values** when loading. The **agent (Devbot) can read and update config** via tools `config_get` and `config_set`; changes are written to the config file and apply to future runs.

Copy `.env.example` to `.env` and fill in your values. **Do not commit `.env`** (it is in `.gitignore`); it may contain secrets and company-specific URLs. The CLI loads config from file (if present) then applies `process.env` (use `dotenv` or run from a shell that sources `.env` if needed).

- **Repo:** `REPO_PATH` (default `.`), `BASE_BRANCH` (default `main`)
- **Jira:** `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_JQL` (your JQL query), `JIRA_JQL_DEFAULT` (default when `JIRA_JQL` not set; default `status != Done`)
- **GitHub:** `GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_REPO`, `GITHUB_ISSUES_LABELS` (comma-separated), `GITHUB_API_URL` (optional; for GitHub Enterprise set your API base, e.g. `https://github.company.com/api/v3`)
- **GitLab:** `GITLAB_HOST` (default `https://gitlab.com`; use your self-hosted URL if needed), `GITLAB_TOKEN`, `GITLAB_PROJECT_ID` (numeric or URL-encoded path, e.g. `group%2Fproject`), `GITLAB_ISSUES_LABELS` (comma-separated)
- **State dir:** `DEV_ISSUE_FIXER_STATE_DIR` (default `~/.devbot`); store file is `runs.json`, config file is `config.json` (agent can update via `config_set` tool).
- **Agent workspace:** `DEV_ISSUE_FIXER_WORKSPACE` (default `~/.devbot/workspace`) — directory for `AGENTS.md`, `MEMORY.md`, and `memory/*.md`. Copy templates from `docs/workspace-templates/`.
- **Devbot (LLM):** `OPENAI_API_KEY` (required for `agent`), `LLM_MODEL` (default `gpt-4o-mini`), optional `OPENAI_BASE_URL`.
- **Logging:** `DEV_ISSUE_FIXER_LOG=info` (default) logs config, discover, run selection, and agent start/end to stderr; `debug` adds tool calls and per-source fetch; `0` or `off` disables.

## Workflow states

DISCOVERED → TRIAGED → REPRODUCING → TEST_AUTHORED → FIXING → REVIEW_PENDING → READY_TO_MR → MR_OPENED → DONE | BLOCKED

### Dev workflow (feature)

1. **Discover** — Fetch issues from Jira/GitHub/GitLab (configure JQL, labels, and sources in `.env` or config); create one run per issue.
2. **List / Get** — Inspect runs and pick one (by state or runId).
3. **Agent** — Run the LLM agent for that run: triage → reproduce → author tests → fix → review; agent uses tools to read/write files, run commands, and advance state.
4. **Advance** — Move the run to the next state (or a specific state) when work is done.
5. **Clear** — Remove a run so the issue can be re-discovered if needed.

Use **chat** for an interactive session: list runs, run the agent, or ask the assistant to run commands and file ops.

## Workspace and memory

The agent uses a **workspace** directory for instructions and persistent memory: `AGENTS.md`, `MEMORY.md`, and `memory/`.

1. **Default workspace:** `~/.devbot/workspace`. Override with `DEV_ISSUE_FIXER_WORKSPACE`.
2. **Setup:** Copy the templates into the workspace:
   ```bash
   mkdir -p ~/.devbot/workspace
   cp docs/workspace-templates/AGENTS.md ~/.devbot/workspace/
   cp docs/workspace-templates/MEMORY.md ~/.devbot/workspace/
   ```
3. **At session start** the agent loads:
   - `AGENTS.md` — agent instructions (optional)
   - `MEMORY.md` or `memory.md` — long-term memory (optional)
   - `memory/YYYY-MM-DD.md` for today and yesterday (optional)
4. **Tools:** When workspace is set, the agent gets:
   - `memory_read` — read a file from the workspace (e.g. `MEMORY.md`, `memory/2026-02-27.md`)
   - `memory_write` — write to workspace memory (e.g. `memory/2026-02-27.md` for daily notes)
5. Optionally make the workspace a git repo to back up memory and AGENTS.md.
6. **Compact:** Run `npx devbot memory compact` to trim `MEMORY.md` (keep tail, max 15k chars) and remove daily files older than 14 days. Bootstrap injection is also capped at 32k chars so context stays bounded.

## Skills

The chat and Devbot agent use **skills** — markdown docs (e.g. `SKILL.md`) that are injected into context so the assistant can follow project-specific instructions (e.g. how to run tests, Jira workflow, coding standards).

1. **Where skills are loaded from (in order):**
   - **Repo:** `repoPath/skills/<name>/SKILL.md` and `repoPath/.agents/skills/<name>/SKILL.md`
   - **Workspace:** same under the workspace dir (`DEV_ISSUE_FIXER_WORKSPACE` or `--workspace-dir`)
   - **Dynamic dirs:** optional `skillsDirs` in config (see below)
2. **Add a skill:** create a folder and put `SKILL.md` inside, e.g. `repo/skills/my-skill/SKILL.md`. The folder name is the skill name; same name in a later source overrides.
3. **Dynamically add more sources:** set `skillsDirs` so extra directories are scanned:
   - **Config file:** in `~/.devbot/config.json` add `"skillsDirs": ["/path/to/skills-root", "/other"]`. Each path can contain `skills/` or `.agents/skills/` subdirs.
   - **Env:** `DEV_ISSUE_FIXER_SKILLS_DIRS=/path/one,/path/two` (comma-separated).
   - **From chat:** use the `config_set` tool with `{ "skillsDirs": ["/path"] }` (or ask the assistant to add a skills directory).
4. **In chat:** type `skills` to list currently loaded skill names. Context is rebuilt each time you send a message, so new or updated `SKILL.md` files are picked up on the next turn.
5. **Size:** combined skills text is capped at 24k chars to keep context bounded.

## Devbot agent (in-app)

The **Devbot** agent runs inside devbot and does the real work for each step: it uses an LLM (OpenAI) with tools `read_file`, `write_file`, `copy_file`, `exec`, and `workflow` to triage, reproduce, fix, and advance the run. Run one cycle with:

```bash
npx devbot agent
npx devbot agent --runId <id>
```

See `docs/ARCHITECTURE.md` for the design.

## License

MIT
