# devbot — Architecture

Design: **gateway** (discover issues) → **core FSM** (states + orchestrator) → **agent** (LLM + tools) → **tools** (read, write, copy_file, exec, workflow). Devbot is the in-app agent that does the real work.

---

## 1. Layers

| Layer | Role | Components |
|-------|------|------------|
| **CLI / entry** | Commands: discover, list, get, advance, **agent** | `src/cli.ts` |
| **Core** | FSM, store, orchestrator, issue sources | `src/fsm.ts`, `store.ts`, `orchestrator.ts`, `sources/` |
| **Agent (Devbot)** | LLM + tool loop for one run | `src/agent/run.ts`, `llm.ts`, `tools.ts` |
| **Runner** | Pick run, build context, run Devbot, advance | `src/runner.ts` |
| **Tools** | read_file, write_file, copy_file, exec, workflow (discover/list/get/advance) | `src/tools/` |

---

## 2. Workflow (FSM)

DISCOVERED → TRIAGED → REPRODUCING → TEST_AUTHORED → FIXING → REVIEW_PENDING → READY_TO_MR → MR_OPENED → DONE | BLOCKED

- **Discover**: fetch issues (Jira/GitHub/GitLab), create runs with state DISCOVERED; store issue summary/description in run.meta.
- **Agent**: for a run, Devbot gets context (run, issue, repo path), uses read_file / write_file / exec to do the step, then calls **workflow** with action **advance** to move to the next state.
- **Advance**: applied by the workflow tool (or CLI); updates run state in the store.

---

## 3. Devbot agent

- **Input**: Run (id, issueKey, state, repoPath, baseBranch, meta.issueSummary, meta.issueDescription).
- **LLM**: OpenAI chat completions with tool calling (config: OPENAI_API_KEY, LLM_MODEL, optional OPENAI_BASE_URL).
- **Loop**: Build system + user message → call LLM with tools → execute tool calls (read_file, write_file, exec, workflow) → append tool results → repeat until no tool calls or max turns (40). When the model calls **workflow** with action **advance**, the run state is updated.
- **Tools**:
  - **read_file(path)** – read file in repo (path relative to repo root).
  - **write_file(path, content)** – write file in repo.
  - **exec(command)** – run shell command in repo (cwd = repo path).
  - **workflow(action, runId?, nextState?, limit?)** – discover / list / get / advance (same semantics as CLI).

---

## 4. Runner

`runAgentCycle()`:

1. Load config and orchestrator (store path from env or default).
2. Resolve run: by `runId` or first non-terminal run from list.
3. Build Devbot context (run + issue from meta + repo path).
4. Call `runDevclawAgent()` (LLM + tool loop).
5. Return { processed, runId, nextState?, error? }.

CLI: `devbot agent [--runId <id>]` runs one cycle and prints the result as JSON.

---

## 5. Config (env)

- **Repo:** REPO_PATH, BASE_BRANCH
- **State:** DEV_ISSUE_FIXER_STATE_DIR
- **Jira / GitHub / GitLab:** (see README)
- **Devbot:** OPENAI_API_KEY, LLM_MODEL (default gpt-4o-mini), OPENAI_BASE_URL (optional)

---

## 6. Comparison with other agents

| Other (e.g. multi-channel gateway) | devbot |
|------------------------------------|------------------|
| Gateway (multi-channel) | CLI + optional scheduler |
| Session-based agent (session, tools) | Devbot (single run, same tool pattern) |
| Broad tool set (sessions, nodes, …) | read_file, write_file, copy_file, exec, workflow |
| State dir + config | DEV_ISSUE_FIXER_STATE_DIR + env |

The workflow (discover → … → advance) and the idea of an agent doing work then advancing are the same; Devbot is a minimal in-app agent for this repo.
