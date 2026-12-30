import { EnvironmentId, ThreadId, type ThreadWorkingCopies } from "@yunoo/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { readWorkingCopiesOutcome, workingCopiesAlert } from "./threadDeletion.ts";

const machine = EnvironmentId.make("machine");
const other = EnvironmentId.make("other");
const target = (
  environmentId: EnvironmentId,
  id: string,
  { hasWorkingCopy = true, automatic = false } = {},
) => ({
  environmentId,
  threadId: ThreadId.make(id),
  hasWorkingCopy,
  automatic,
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
      undecided: 0,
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
        "After a last check that all work there was sent. Files Git ignores, such as .env, go too.",
        "",
        "2 working copies stay, unless you delete them too",
        "All work there was sent. Files Git ignores, such as .env, go too.",
        "",
        "1 working copy stays for now",
        "Work that was never sent: 1",
      ].join("\n"),
      deleteTooText: "Delete with working copies",
    });
  });

  it.each([
    [
      false,
      { undecided: 0, stays: [{ reason: "unchecked", count: 1 }] },
      "The working copy stays for now\nYunoo could not check that its work was sent",
    ],
    [
      true,
      { undecided: 1, stays: [] },
      "The working copy may be deleted too\nAfter a last check that all work there was sent. Files Git ignores, such as .env, go too.",
    ],
  ] as const)(
    "with no answer in time, says a copy stays only where the machine keeps copies (deletes them: %s)",
    async (automatic, expected, message) => {
      vi.useFakeTimers();
      const outcome = readWorkingCopiesOutcome(
        [
          target(machine, "a", { automatic }),
          target(machine, "b", { hasWorkingCopy: false, automatic }),
        ],
        { ask: () => new Promise(() => {}), canDelete: () => true, timeoutMs: 3_000 },
      );
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await outcome).toEqual({ goes: 0, optional: 0, offers: [], ...expected });
      expect(workingCopiesAlert(await outcome, false)).toEqual({ message, deleteTooText: null });
    },
  );

  it("does not say that a copy stays when the machine that deletes copies could not check it", async () => {
    const outcome = await readWorkingCopiesOutcome(
      [target(machine, "a", { automatic: true }), target(machine, "b", { automatic: true })],
      {
        ask: async () => ({
          copies: [
            copy("a", { automatic: true, kept: "unchecked" }),
            copy("b", { automatic: true, kept: "unsent-work" }),
          ],
        }),
        canDelete: () => true,
      },
    );
    expect(outcome).toMatchObject({
      undecided: 1,
      stays: [{ reason: "unsent-work", count: 1 }],
    });
  });
});
