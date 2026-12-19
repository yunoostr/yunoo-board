import { RunId } from "@yunoo/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";
import type { BotThread } from "@yunoo/client-runtime/state/botStatus";
import { useBotMood } from "./useBotMood";

const START = "2026-12-10T10:00:00.000Z";

const thread = (completedAt: string | null) =>
  ({
    hasActionableProposedPlan: false,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    interactionMode: "default",
    runtime: null,
    latestRun:
      completedAt === null
        ? null
        : {
            runId: RunId.make("run"),
            status: "completed",
            requestedAt: null,
            startedAt: null,
            completedAt,
            assistantMessageId: null,
          },
  }) as unknown as BotThread;

function Mood(props: { threads: ReadonlyArray<BotThread> }) {
  return <span>{useBotMood(props.threads)}</span>;
}

describe("useBotMood", () => {
  it("reads a fresh clock: a task ending after an hour shows done, then idle 2 minutes later", async () => {
    using _timers = fakeTimers({ now: Date.parse(START) });
    await using screen = await render(<Mood threads={[thread(null)]} />);
    expect(screen.container.textContent).toBe("idle");

    await act(() => vi.advanceTimersByTime(60 * 60 * 1000));
    const setTimeoutCalls = vi.spyOn(globalThis, "setTimeout");
    const endedAt = new Date(Date.parse(START) + 60 * 60 * 1000).toISOString();
    await screen.rerender(<Mood threads={[thread(endedAt)]} />);
    expect(screen.container.textContent).toBe("done");
    expect(setTimeoutCalls).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTime(2 * 60 * 1000));
    expect(screen.container.textContent).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);
  });
});
