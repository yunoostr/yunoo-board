import {
  type DesignApplyInput,
  type DesignElement,
  DesignElementId,
  DesignError,
  ProjectId,
} from "@yunoo/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { type DesignSendOutcome, makeDesignOutbox, sendDesignBatch } from "./designOutbox";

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

  it("goes on for as long as the connection is lost", async () => {
    const lost = Array.from({ length: 50 }, (): DesignSendOutcome => ({ type: "lost" }));
    const { outcome, sent, waits } = await send(resized, ...lost, saved);
    expect(outcome).toBe(saved);
    expect(new Set(sent)).toEqual(new Set([resized]));
    expect(Math.max(...waits)).toBe(4000);
  });

  it("puts a new size on top of what someone else changed meanwhile", async () => {
    const { outcome, sent } = await send(resized, changedMeanwhile(), saved);
    expect(outcome).toBe(saved);
    expect(sent[1]!.operations).toEqual([{ ...resized.operations[0], expectedVersion: 7 }]);
    expect(sent[1]!.batchId).not.toBe("first");
  });

  it("puts no points of a path over other ones, and says so", async () => {
    const redrawn: DesignApplyInput = {
      ...resized,
      operations: [{ type: "update", id, expectedVersion: 1, props: { data: "M0,0L9,9" } }],
    };
    const sendOver = async (isRedrawn: boolean) => {
      const sent: Array<DesignApplyInput> = [];
      const outcome = await sendDesignBatch(
        async (input) => (sent.push(input) === 1 ? changedMeanwhile() : saved),
        redrawn,
        async () => {},
        true,
        { revision: 0, has: () => false, isElsewhere: () => false, isRedrawn: () => isRedrawn },
      );
      return { type: outcome.type, count: sent.length };
    };
    expect(await sendOver(true)).toEqual({ type: "refused", count: 1 });
    expect(await sendOver(false)).toEqual({ type: "saved", count: 2 });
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

it("keeps what was changed without a connection, and sends each change once, in order", async () => {
  vi.useFakeTimers();
  try {
    let isConnected = false;
    const received: Array<DesignApplyInput> = [];
    const outbox = makeDesignOutbox();
    const onRefused = vi.fn<() => void>();
    const change = (width: number) =>
      outbox.send(
        {
          operations: [{ type: "update", id, expectedVersion: 1, props: { width } }],
          restored: [],
          step: { changed: [], created: [], deleted: [] },
          isOnTop: true,
          onRefused,
        },
        {
          target,
          file: { format: 1, revision: 4, elements: new Map(), batches: [] },
          apply: async (input) => {
            if (!isConnected) return { type: "lost" };
            received.push(input);
            return { type: "saved", result: { revision: 4 + received.length, versions: {} } };
          },
        },
      );
    change(200);
    change(300);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const kept = outbox.pending().map(({ batchId }) => batchId);
    expect(kept).toHaveLength(2);

    isConnected = true;
    await vi.advanceTimersByTimeAsync(4000);
    expect(received.map(({ batchId }) => batchId)).toEqual(kept);
    expect(outbox.pending().map(({ revision }) => revision)).toEqual([5, 6]);
    expect(onRefused).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
