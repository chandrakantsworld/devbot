import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createDevIssueFixerStore } from "./store.js";

describe("devbot store", () => {
  it("createRun and getRun round-trip", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "devbot-store-"));
    const storePath = path.join(dir, "runs.json");
    const store = await createDevIssueFixerStore(storePath);

    const run = await store.createRun({
      id: "run-1",
      issueKey: "PROJ-1",
      state: "DISCOVERED",
      repoPath: "/repo",
      baseBranch: "main",
    });

    expect(run.id).toBe("run-1");
    expect(run.issueKey).toBe("PROJ-1");
    expect(run.state).toBe("DISCOVERED");
    expect(run.createdAtMs).toBeGreaterThan(0);
    expect(run.updatedAtMs).toBe(run.createdAtMs);

    const got = await store.getRun("run-1");
    expect(got).not.toBeNull();
    expect(got?.id).toBe("run-1");
    expect(got?.state).toBe("DISCOVERED");
  });

  it("getRun returns null for missing id", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "devbot-store-"));
    const store = await createDevIssueFixerStore(path.join(dir, "runs.json"));
    expect(await store.getRun("missing")).toBeNull();
  });

  it("listRuns returns runs sorted by updatedAtMs descending", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "devbot-store-"));
    const store = await createDevIssueFixerStore(path.join(dir, "runs.json"));

    await store.createRun({
      id: "a",
      issueKey: "X-1",
      state: "DISCOVERED",
      repoPath: "/r",
      baseBranch: "main",
    });
    await store.createRun({
      id: "b",
      issueKey: "X-2",
      state: "TRIAGED",
      repoPath: "/r",
      baseBranch: "main",
    });

    const list = await store.listRuns(undefined, 10);
    expect(list.length).toBe(2);
    expect(list[0].updatedAtMs).toBeGreaterThanOrEqual(list[1].updatedAtMs);
  });

  it("listRuns filters by state when provided", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "devbot-store-"));
    const store = await createDevIssueFixerStore(path.join(dir, "runs.json"));

    await store.createRun({
      id: "r1",
      issueKey: "K-1",
      state: "DISCOVERED",
      repoPath: "/r",
      baseBranch: "main",
    });
    await store.createRun({
      id: "r2",
      issueKey: "K-2",
      state: "TRIAGED",
      repoPath: "/r",
      baseBranch: "main",
    });

    const discovered = await store.listRuns("DISCOVERED", 10);
    expect(discovered.length).toBe(1);
    expect(discovered[0].state).toBe("DISCOVERED");
  });

  it("updateState advances state when transition is valid", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "devbot-store-"));
    const store = await createDevIssueFixerStore(path.join(dir, "runs.json"));

    await store.createRun({
      id: "adv-1",
      issueKey: "P-1",
      state: "DISCOVERED",
      repoPath: "/r",
      baseBranch: "main",
    });

    const ok = await store.updateState("adv-1", "TRIAGED");
    expect(ok).toBe(true);

    const run = await store.getRun("adv-1");
    expect(run?.state).toBe("TRIAGED");
  });

  it("updateState returns false when transition is invalid", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "devbot-store-"));
    const store = await createDevIssueFixerStore(path.join(dir, "runs.json"));

    await store.createRun({
      id: "inv-1",
      issueKey: "P-2",
      state: "DISCOVERED",
      repoPath: "/r",
      baseBranch: "main",
    });

    const ok = await store.updateState("inv-1", "FIXING");
    expect(ok).toBe(false);

    const run = await store.getRun("inv-1");
    expect(run?.state).toBe("DISCOVERED");
  });

  it("getRunByIssue returns latest run for issue", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "devbot-store-"));
    const store = await createDevIssueFixerStore(path.join(dir, "runs.json"));

    await store.createRun({
      id: "old",
      issueKey: "SAME",
      state: "DONE",
      repoPath: "/r",
      baseBranch: "main",
    });
    await store.createRun({
      id: "new",
      issueKey: "SAME",
      state: "DISCOVERED",
      repoPath: "/r",
      baseBranch: "main",
    });

    const byIssue = await store.getRunByIssue("SAME");
    expect(byIssue?.id).toBe("new");
  });
});
