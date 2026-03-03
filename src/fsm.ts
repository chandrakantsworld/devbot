import { logDebug } from "./logger.js";
import type { WorkflowState } from "./types.js";

const TRANSITIONS: Record<WorkflowState, WorkflowState[]> = {
  DISCOVERED: ["TRIAGED", "BLOCKED"],
  TRIAGED: ["REPRODUCING", "BLOCKED"],
  REPRODUCING: ["TEST_AUTHORED", "BLOCKED"],
  TEST_AUTHORED: ["FIXING", "BLOCKED"],
  FIXING: ["REVIEW_PENDING", "BLOCKED"],
  REVIEW_PENDING: ["READY_TO_MR", "FIXING", "BLOCKED"],
  READY_TO_MR: ["MR_OPENED", "BLOCKED"],
  MR_OPENED: ["DONE", "BLOCKED"],
  DONE: [],
  BLOCKED: [
    "DISCOVERED",
    "TRIAGED",
    "REPRODUCING",
    "TEST_AUTHORED",
    "FIXING",
    "REVIEW_PENDING",
    "READY_TO_MR",
    "MR_OPENED",
  ],
};

export function getNextStates(current: WorkflowState): WorkflowState[] {
  return TRANSITIONS[current] ?? [];
}

export function canTransition(from: WorkflowState, to: WorkflowState): boolean {
  const allowed = getNextStates(from).includes(to);
  if (!allowed) logDebug("fsm: canTransition", { from, to, allowed });
  return allowed;
}

export function isTerminal(state: WorkflowState): boolean {
  return state === "DONE" || state === "BLOCKED";
}
