import { EnvironmentId, ThreadId, type ThreadWorkingCopies } from "@yunoo/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { readWorkingCopiesOutcome, workingCopiesAlert } from "./threadDeletion.ts";

const machine = EnvironmentId.make("machine");
const other = EnvironmentId.make("other");
const target = (environmentId: EnvironmentId, id: string, hasWorkingCopy = true) => ({
  environmentId,
  threadId: ThreadId.make(id),
  hasWorkingCopy,
});
type Copy = ThreadWorkingCopies["copies"][number];
const copy = (id: string, over: Partial<Copy> = {}): Copy => ({
  threadIds: [ThreadId.make(id)],
  path: `/copies/${id}`,
  automatic: false,
  kept: null,
  ...over,
});

afterEach(() => vi.useRealTimers());

describe("the working copies of threads about to be deleted", () => {
  it("asks each machine once and adds up their answers", async () => {
    const ask = vi.fn(async (environmentId: EnvironmentId) => ({
      copies:
        environmentId === machine
          ? [copy("a"), copy("b", { automatic: true })]
          : [copy("c", { kept: "unsent-work" }), copy("d")],
    }));
    const outcome = await readWorkingCopiesOutcome(
      [target(machine, "a"), target(other, "c"), target(machine, "b"), target(other, "d")],
      { ask, canDelete: () => true },
    );
    expect(ask.mock.calls).toEqual([
      [machine, ["a", "b"]],
      [other, ["c", "d"]],
    ]);
    expect(outcome).toEqual({
      goes: 1,
      optional: 2,
      stays: [{ reason: "unsent-work", count: 1 }],
      offers: [
        { environmentId: machine, threadIds: ["a"] },
        { environmentId: other, threadIds: ["d"] },
      ],
    });
    expect(workingCopiesAlert(outcome, true)).toEqual({
      message: [
        "1 working copy is deleted too",
        "After a last check that all work there was sent. Files Git ignores, such as .env, go with it.",
        "",
        "2 working copies stay, unless you delete them too",
        "All work there was sent. Files Git ignores, such as .env, go with it.",
        "",
        "1 working copy stays for now",
        "Work that was never sent: 1",
      ].join("\n"),
      deleteTooText: "Delete with working copies",
    });
  });

  it("offers nothing on a machine that is silent, and counts only the copies it is known to have", async () => {
    vi.useFakeTimers();
    const outcome = readWorkingCopiesOutcome([target(machine, "a"), target(machine, "b", false)], {
      ask: () => new Promise(() => {}),
      canDelete: () => true,
      timeoutMs: 3_000,
    });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await outcome).toEqual({
      goes: 0,
      optional: 0,
      stays: [{ reason: "unchecked", count: 1 }],
      offers: [],
    });
    expect(workingCopiesAlert(await outcome, false)).toEqual({
      message: "The working copy stays for now\nYunoo could not check that its work was sent",
      deleteTooText: null,
    });
  });
});
