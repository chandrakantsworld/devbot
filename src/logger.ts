/**
 * Simple stderr logger. Enable with DEV_ISSUE_FIXER_LOG=1 or DEBUG=1.
 * Use DEV_ISSUE_FIXER_LOG=debug for verbose (tool calls, turns).
 * Logs go to stderr so JSON stdout stays clean.
 * Uses ansi (dim, info) when color is enabled (respects NO_COLOR and --no-color).
 */
import { dim, info, success } from "./terminal/ansi.js";

const PREFIX = "[devbot]";

function env(key: string): string | undefined {
  return process.env[key]?.trim() || undefined;
}

function level(): "off" | "info" | "debug" {
  const v = env("DEV_ISSUE_FIXER_LOG") ?? env("DEBUG");
  if (v === "0" || v === "off") return "off";
  if (v === "debug" || v === "2") return "debug";
  return "info";
}

const currentLevel = level();

function formatLine(msg: string, data?: Record<string, unknown>, debug = false): string {
  const ts = new Date().toISOString();
  const dataStr = data ? ` ${JSON.stringify(data)}` : "";
  const label = debug ? "[debug] " : "";
  return `${dim(PREFIX + " " + ts + " " + label)}${info(msg)}${dim(dataStr)}\n`;
}

export function logInfo(msg: string, data?: Record<string, unknown>): void {
  if (currentLevel === "off") return;
  process.stderr.write(formatLine(msg, data, false));
}

export function logDebug(msg: string, data?: Record<string, unknown>): void {
  if (currentLevel !== "debug") return;
  process.stderr.write(formatLine(msg, data, true));
}

/** One-line progress for agent run (turn, state, tool, args). Only at info level; respects color. */
export function logProgress(
  turn: number,
  state: string,
  tool?: string,
  argsSummary?: string,
): void {
  if (currentLevel === "off") return;
  const turnPart = dim(`  Turn ${turn}  `);
  const statePart = info(state);
  const rest =
    tool != null ? `  ${success(tool)}${argsSummary ? dim("  " + argsSummary) : ""}` : "";
  process.stderr.write(`${turnPart}${statePart}${rest}\n`);
}
