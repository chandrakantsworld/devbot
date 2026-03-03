import { describe, expect, it } from "vitest";
import { canTransition, getNextStates, isTerminal } from "./fsm.js";
import type { WorkflowState } from "./types.js";

describe("devbot FSM", () => {
  it("getNextStates returns allowed transitions", () => {
    expect(getNextStates("DISCOVERED")).toEqual(["TRIAGED", "BLOCKED"]);
    expect(getNextStates("TRIAGED")).toEqual(["REPRODUCING", "BLOCKED"]);
    expect(getNextStates("FIXING")).toEqual(["REVIEW_PENDING", "BLOCKED"]);
    expect(getNextStates("MR_OPENED")).toEqual(["DONE", "BLOCKED"]);
    expect(getNextStates("DONE")).toEqual([]);
    expect(getNextStates("BLOCKED")).toContain("DISCOVERED");
    expect(getNextStates("BLOCKED")).toContain("FIXING");
  });

  it("canTransition allows valid moves", () => {
    expect(canTransition("DISCOVERED", "TRIAGED")).toBe(true);
    expect(canTransition("DISCOVERED", "BLOCKED")).toBe(true);
    expect(canTransition("TRIAGED", "REPRODUCING")).toBe(true);
    expect(canTransition("FIXING", "REVIEW_PENDING")).toBe(true);
    expect(canTransition("MR_OPENED", "DONE")).toBe(true);
  });

  it("canTransition rejects invalid moves", () => {
    expect(canTransition("DISCOVERED", "FIXING")).toBe(false);
    expect(canTransition("TRIAGED", "DONE")).toBe(false);
    expect(canTransition("DONE", "DISCOVERED")).toBe(false);
  });

  it("isTerminal is true only for DONE and BLOCKED", () => {
    const terminal: WorkflowState[] = ["DONE", "BLOCKED"];
    const nonTerminal: WorkflowState[] = [
      "DISCOVERED",
      "TRIAGED",
      "REPRODUCING",
      "TEST_AUTHORED",
      "FIXING",
      "REVIEW_PENDING",
      "READY_TO_MR",
      "MR_OPENED",
    ];
    for (const s of terminal) {
      expect(isTerminal(s)).toBe(true);
    }
    for (const s of nonTerminal) {
      expect(isTerminal(s)).toBe(false);
    }
  });
});
