# AGENTS.md — Devbot

Agent instructions and workspace memory. This file is loaded at session start and injected into the agent context.

## Session start

- Read `MEMORY.md` (or `memory.md`) and today + yesterday in `memory/` when present. They are auto-loaded; use `memory_read` to fetch other memory files.
- Use `memory_write` to store decisions, learnings, and open loops in `memory/YYYY-MM-DD.md` or `MEMORY.md`.

## Memory system

- **Daily notes:** `memory/YYYY-MM-DD.md` — create via `memory_write` with path e.g. `memory/2026-02-27.md`.
- **Long-term:** `MEMORY.md` — durable facts, preferences, and decisions.
- Capture: decisions, preferences, constraints, open loops. Avoid secrets unless explicitly requested.

## Workflow

- You work through states: DISCOVERED → TRIAGED → … → DONE. Call `workflow` with action `advance` when the step is complete and tests pass.
- After any code change, run tests; fix failing tests before advancing.
- Never commit or push to main/master. Work on a branch (e.g. fix/ISSUE-123).

## Backup

Treat the workspace directory as the agent’s memory. Default: `~/.devbot/workspace`. Optionally make it a git repo (e.g. private) to back up AGENTS.md and memory files.
