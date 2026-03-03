import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createDevIssueFixerOrchestrator } from "./orchestrator.js";
import { createDevIssueFixerStore } from "./store.js";
import type { DevIssueFixerConfig } from "./types.js";

describe("devbot orchestrator", () => {
  async function withTempStore(
    fn: (storePath: string, config: DevIssueFixerConfig) => Promise<void>,
  ): Promise<void> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "devbot-orch-"));
    const storePath = path.join(dir, "runs.json");
    const config: DevIssueFixerConfig = {
      repoPath: dir,
      baseBranch: "main",
    };
    await fn(storePath, config);
  }

  it("discover with no sources returns empty issues and zero runs", async () => {
    await withTempStore(async (storePath, config) => {
      const orch = await createDevIssueFixerOrchestrator({ config, storePath });
      const result = await orch.discover();
      expect(result.issues).toEqual([]);
      expect(result.runsCreated).toBe(0);
    });
  });

  it("listRuns and getRun after creating run via store", async () => {
    await withTempStore(async (storePath, config) => {
      const store = await createDevIssueFixerStore(storePath);
      await store.createRun({
        id: "list-get-1",
        issueKey: "J-1",
        state: "TRIAGED",
        repoPath: config.repoPath,
        baseBranch: config.baseBranch,
      });

      const orch = await createDevIssueFixerOrchestrator({ config, storePath });
      const list = await orch.listRuns(undefined, 10);
      expect(list.length).toBe(1);
      expect(list[0].issueKey).toBe("J-1");
      expect(list[0].state).toBe("TRIAGED");

      const run = await orch.getRun("list-get-1");
      expect(run?.id).toBe("list-get-1");
      expect(run?.state).toBe("TRIAGED");
    });
  });

  it("getNextState returns next in order", async () => {
    await withTempStore(async (storePath, config) => {
      const orch = await createDevIssueFixerOrchestrator({ config, storePath });
      const store = await createDevIssueFixerStore(storePath);
      await store.createRun({
        id: "next-1",
        issueKey: "N-1",
        state: "DISCOVERED",
        repoPath: config.repoPath,
        baseBranch: config.baseBranch,
      });
      const run = await orch.getRun("next-1");
      expect(run).not.toBeNull();
      expect(orch.getNextState(run!)).toBe("TRIAGED");

      await store.updateState("next-1", "TRIAGED");
      const run2 = await orch.getRun("next-1");
      expect(orch.getNextState(run2!)).toBe("REPRODUCING");

      await store.updateState("next-1", "DONE");
      const run3 = await orch.getRun("next-1");
      expect(orch.getNextState(run3!)).toBeNull();
    });
  });

  it("advance updates run state", async () => {
    await withTempStore(async (storePath, config) => {
      const store = await createDevIssueFixerStore(storePath);
      await store.createRun({
        id: "adv-1",
        issueKey: "A-1",
        state: "DISCOVERED",
        repoPath: config.repoPath,
        baseBranch: config.baseBranch,
      });

      const orch = await createDevIssueFixerOrchestrator({ config, storePath });
      const ok = await orch.advance("adv-1", "TRIAGED");
      expect(ok).toBe(true);

      const run = await orch.getRun("adv-1");
      expect(run?.state).toBe("TRIAGED");
    });
  });
});
