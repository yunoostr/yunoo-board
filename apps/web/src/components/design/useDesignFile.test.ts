import {
  type DesignApplyInput,
  type DesignElement,
  DesignElementId,
  DesignError,
  ProjectId,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { type DesignSendOutcome, sendDesignBatch } from "./useDesignFile";

const id = DesignElementId.make("frame");
const target = { type: "project", projectId: ProjectId.make("project") } as const;
const resized: DesignApplyInput = {
  target,
  batchId: "first",
  operations: [{ type: "update", id, expectedVersion: 1, props: { width: 200 } }],
};
const deleted: DesignApplyInput = {
  target,
  batchId: "first",
  operations: [{ type: "delete", id, expectedVersion: 1, seenRevision: 4 }],
};
const now: DesignElement = {
  id,
  parentId: null,
  order: "a0",
  type: "frame",
  version: 7,
  props: { width: 90 },
};
const changedMeanwhile = (gone: ReadonlyArray<DesignElementId> = []): DesignSendOutcome => ({
  type: "refused",
  error: new DesignError({ reason: "conflict", message: "changed", elements: [now], gone }),
});
const saved: DesignSendOutcome = { type: "saved", result: { revision: 9, versions: { frame: 8 } } };

/** Sends to a server that gives these answers in turn, and returns what it was sent. */
const send = (batch: DesignApplyInput, ...answers: ReadonlyArray<DesignSendOutcome>) =>
  sendAs(true, batch, ...answers);
async function sendAs(
  isOnTop: boolean,
  batch: DesignApplyInput,
  ...answers: ReadonlyArray<DesignSendOutcome>
) {
  const sent: Array<DesignApplyInput> = [];
  const waits: Array<number> = [];
  const outcome = await sendDesignBatch(
    async (input) => answers[Math.min(sent.push(input), answers.length) - 1]!,
    batch,
    async (ms) => void waits.push(ms),
    isOnTop,
  );
  return { outcome, sent, waits };
}

describe("sendDesignBatch", () => {
  it("sends the very same batch again when its answer was lost, so it is applied once", async () => {
    const { outcome, sent, waits } = await send(resized, { type: "lost" }, { type: "lost" }, saved);
    expect(outcome).toBe(saved);
    expect(sent).toEqual([resized, resized, resized]);
    expect(waits).toHaveLength(2);
  });

  it("gives up on a server that never answers", async () => {
    const { outcome, sent } = await send(resized, { type: "lost" });
    expect(outcome).toEqual({ type: "lost" });
    expect(sent).toHaveLength(5);
  });

  it("puts a new size on top of what someone else changed meanwhile", async () => {
    const { outcome, sent } = await send(resized, changedMeanwhile(), saved);
    expect(outcome).toBe(saved);
    expect(sent[1]!.operations).toEqual([{ ...resized.operations[0], expectedVersion: 7 }]);
    expect(sent[1]!.batchId).not.toBe("first");
  });

  it("does not go on top when it is not to", async () => {
    const { outcome, sent } = await sendAs(false, resized, { type: "lost" }, changedMeanwhile());
    expect(outcome.type).toBe("refused");
    expect(sent).toEqual([resized, resized]);
  });

  it("never deletes over a change the person has not seen", async () => {
    const { outcome, sent } = await send(deleted, changedMeanwhile(), saved);
    expect(outcome.type).toBe("refused");
    expect(sent).toEqual([deleted]);
  });

  it("does not bring back what is gone", async () => {
    const { outcome, sent } = await send(resized, changedMeanwhile([id]), saved);
    expect(outcome.type).toBe("refused");
    expect(sent).toHaveLength(1);
  });
});
