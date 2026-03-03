/** ANSI helpers for CLI. Disabled when NO_COLOR, --no-color, or non-TTY. */
const NO_COLOR = process.env.NO_COLOR != null && process.env.NO_COLOR !== "";
const ARGV_NO_COLOR = process.argv.includes("--no-color");
const isTTY = process.stdout?.isTTY === true;

export function isColorEnabled(): boolean {
  return !NO_COLOR && !ARGV_NO_COLOR && isTTY;
}

export function dim(s: string): string {
  return isColorEnabled() ? "\u001b[2m" + s + "\u001b[22m" : s;
}

export function success(s: string): string {
  return isColorEnabled() ? "\u001b[32m" + s + "\u001b[39m" : s;
}

export function error(s: string): string {
  return isColorEnabled() ? "\u001b[31m" + s + "\u001b[39m" : s;
}

export function info(s: string): string {
  return isColorEnabled() ? "\u001b[36m" + s + "\u001b[39m" : s;
}
