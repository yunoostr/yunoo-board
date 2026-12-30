import type { LegendListRef } from "@legendapp/list/react";
import { BotId, EnvironmentId, MessageId, RunId } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { createRef, type ComponentProps } from "react";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { cdp } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";

vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useBotsOf: ((environmentId: string | null) => ({
    environmentId,
    loaded: true,
    bots:
      environmentId === null
        ? []
        : [
            {
              id: "colette",
              name: "Colette",
              updatedAt: "2026-12-29T10:00:00.000Z",
              picture: { kind: "yunoo", color: "#ef5da8", accessory: "beret" },
            },
          ],
  })) as never,
}));

const design = vi.hoisted(() => ({ isNew: false }));
vi.mock(import("~/hooks/useNewDesign"), async (original) => ({
  ...(await original()),
  useNewDesign: () => design.isNew,
}));

import { MessagesTimeline } from "./MessagesTimeline";

type TimelineProps = ComponentProps<typeof MessagesTimeline>;
type Entry = TimelineProps["timelineEntries"][number];

const ENVIRONMENT_ID = EnvironmentId.make("environment-local");
const RUN = RunId.make("run-1");
const BOT = BotId.make("colette");
const NOW = "2026-12-29T10:00:00.000Z";

function props(working: boolean): Omit<TimelineProps, "timelineEntries"> {
  return {
    isWorking: working,
    runningRunId: working ? RUN : null,
    activeTurnStartedAt: working ? NOW : null,
    latestRun: {
      runId: RUN,
      status: working ? "running" : "completed",
      startedAt: NOW,
      completedAt: working ? null : "2026-12-29T10:00:16.000Z",
    },
    listRef: createRef<LegendListRef | null>(),
    turnDiffSummaries: [],
    runs: [],
    routeThreadKey: `environment-local:thread-${Math.random().toString(36).slice(2)}`,
    onOpenThread: () => {},
    supportsConversationRollback: false,
    onRevertToTurnCount: () => {},
    isRevertingCheckpoint: false,
    onImageExpand: () => {},
    activeThreadEnvironmentId: ENVIRONMENT_ID,
    markdownCwd: undefined,
    resolvedTheme: "light",
    timestampFormat: "locale",
    workspaceRoot: undefined,
    anchorMessageId: null,
    onAnchorReady: () => {},
    onAnchorSizeChanged: () => {},
    contentInsetEndAdjustment: 0,
    emptyPlaceholderInset: 0,
    liveFollowEnabled: true,
    onIsAtEndChange: () => {},
  };
}

function message(id: string, role: "user" | "assistant", text: string): Entry {
  return {
    id,
    kind: "message",
    createdAt: NOW,
    message: {
      id: MessageId.make(id),
      role,
      text,
      runId: RUN,
      createdAt: NOW,
      updatedAt: NOW,
      streaming: false,
    },
  };
}

function command(id: string, text: string): Entry {
  return {
    id,
    kind: "work",
    createdAt: NOW,
    entry: {
      id,
      createdAt: NOW,
      runId: RUN,
      label: "Ran command",
      command: text,
      tone: "tool",
      itemType: "command_execution",
      toolLifecycleStatus: "completed",
    },
  };
}

function thought(id: string, detail: string): Entry {
  return {
    id,
    kind: "work",
    createdAt: NOW,
    entry: {
      id,
      createdAt: NOW,
      runId: RUN,
      label: "Thinking",
      detail,
      tone: "thinking",
      itemType: "reasoning",
      toolLifecycleStatus: "completed",
    },
  };
}

function subagent(title: string, status: string, result: string | null): Entry {
  const id = `subagent-${title}`;
  const at = DateTime.makeUnsafe(NOW);
  return {
    id,
    kind: "event",
    createdAt: NOW,
    projectedItem: {
      position: 0,
      visibility: "local",
      sourceThreadId: "thread-1",
      sourceItemId: id,
      item: {
        id,
        type: "subagent",
        threadId: "thread-1",
        runId: RUN,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status,
        title,
        startedAt: at,
        completedAt: null,
        updatedAt: at,
        subagentId: id,
        origin: "provider_native",
        driver: "claudeAgent",
        providerInstanceId: "claudeAgent",
        childThreadId: `child-${title}`,
        prompt: title,
        result,
      },
    },
  } as never;
}

const ask = message("ask", "user", "Which evening?");
const liveLines = (container: HTMLElement) => container.querySelectorAll("[data-live-status]");
const face = (container: HTMLElement) =>
  container.querySelector('[data-timeline-row-kind="live-status"] svg[data-state]');

describe("the last line of a conversation", () => {
  it("says what the bot does, on one line, and opens its work in one click", async () => {
    const entries = [
      ask,
      thought("t1", "I look at the requests. Then I compare."),
      command("c1", "ls planning"),
      command("c2", "sort evenings.csv"),
    ];
    const base = props(true);
    await using screen = await render(
      <MessagesTimeline {...base} botId={BOT} timelineEntries={entries} />,
    );
    const line = screen.getByRole("button", { name: /I look at the requests/ });
    await expect.element(line).toHaveAttribute("aria-expanded", "false");
    expect(liveLines(screen.container)).toHaveLength(1);
    expect(face(screen.container)?.getAttribute("data-state")).toBe("working");
    expect(screen.container.textContent).not.toContain("Working for");
    expect(screen.container.querySelectorAll("[data-timeline-row-id]")).toHaveLength(2);

    await screen.rerender(
      <MessagesTimeline
        {...base}
        botId={BOT}
        timelineEntries={[...entries, command("c3", "wc -l evenings.csv")]}
      />,
    );
    expect(liveLines(screen.container)).toHaveLength(1);
    expect(screen.container.querySelectorAll("[data-timeline-row-id]")).toHaveLength(2);

    await line.click();
    await vi.waitFor(() =>
      expect(
        liveLines(screen.container)[0]!.querySelector("button")!.getAttribute("aria-expanded"),
      ).toBe("true"),
    );
    await vi.waitFor(() =>
      expect(screen.container.querySelectorAll("[data-timeline-row-id]").length).toBeGreaterThan(2),
    );
  });

  it("names the kind of step, without a face, in a thread that has no bot", async () => {
    await using screen = await render(
      <MessagesTimeline {...props(true)} timelineEntries={[ask, command("c1", "ls planning")]} />,
    );
    await expect
      .element(screen.getByRole("button", { name: /Running commands/ }))
      .toBeInTheDocument();
    expect(liveLines(screen.container)).toHaveLength(1);
    expect(face(screen.container)).toBeNull();
  });

  it("waits for the subagents that outlive the turn, and drops its phrase with the thread", async () => {
    const base = props(true);
    const running = subagent("Read the requests", "running", null);
    await using screen = await render(
      <MessagesTimeline
        {...base}
        latestRun={{ ...base.latestRun!, turnEnded: true }}
        botId={BOT}
        timelineEntries={[ask, running, message("reply", "assistant", "I will tell you.")]}
      />,
    );
    await expect.element(screen.getByText("Waiting on a subagent").first()).toBeVisible();

    await screen.rerender(
      <MessagesTimeline
        {...props(true)}
        botId={BOT}
        timelineEntries={[ask, thought("t1", "I look at the requests.")]}
      />,
    );
    const line = liveLines(screen.container)[0]!.textContent;
    expect(line).toContain("I look at the requests");
    expect(line).not.toContain("Waiting on a subagent");
  });

  it("leaves the bot's face after the reply, except in the new design", async () => {
    onTestFinished(() => {
      design.isNew = false;
    });
    const entries = [ask, message("reply", "assistant", "Thursday.")];
    await using current = await render(
      <MessagesTimeline {...props(false)} botId={BOT} timelineEntries={entries} />,
    );
    await vi.waitFor(() => expect(face(current.container)).not.toBeNull());

    design.isNew = true;
    await using next = await render(
      <MessagesTimeline {...props(false)} botId={BOT} timelineEntries={entries} />,
    );
    await expect.element(next.getByText("Thursday.").last()).toBeVisible();
    expect(face(next.container)).toBeNull();
  });

  it("moves nothing when the reader asked for less motion", async () => {
    await cdp().send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    onTestFinished(async () => {
      await cdp().send("Emulation.setEmulatedMedia", { features: [] });
    });
    await using screen = await render(
      <MessagesTimeline
        {...props(true)}
        botId={BOT}
        timelineEntries={[ask, thought("t1", "I look at the requests.")]}
      />,
    );
    await expect.element(screen.getByText("I look at the requests").first()).toBeInTheDocument();
    const row = screen.container.querySelector('[data-timeline-row-kind="live-status"]')!;
    const running = row
      .getAnimations({ subtree: true })
      .filter((animation) => animation.playState === "running");
    expect(running).toEqual([]);
  });
});

describe("the work behind a reply", () => {
  it("opens under the reply it led to", async () => {
    await using screen = await render(
      <MessagesTimeline
        {...props(false)}
        timelineEntries={[
          ask,
          command("c1", "ls planning"),
          message("reply", "assistant", "Thursday."),
        ]}
      />,
    );
    const button = screen.getByRole("button", { name: "See the work" });
    await button.click();
    await expect.element(screen.getByRole("button", { name: "Hide the work" })).toBeVisible();
    await vi.waitFor(() => {
      const rows = [...screen.container.querySelectorAll<HTMLElement>("[data-timeline-row-id]")];
      expect(
        rows
          .toSorted((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
          .map((row) => row.dataset.timelineRowId),
      ).toEqual(["ask", "reply", "c1"]);
    });
  });
});

describe("subagents", () => {
  it("shows what each one found, folds the finished list, and never folds a failed one", async () => {
    const base = props(true);
    const list = (last: string, found: string | null) => [
      ask,
      subagent("Read the requests", "completed", "42 requests, 19 for Thursday. Details follow."),
      subagent("Compare the evenings", last, found),
    ];
    await using screen = await render(
      <MessagesTimeline {...base} timelineEntries={list("running", null)} />,
    );
    await expect.element(screen.getByText("42 requests, 19 for Thursday.")).toBeVisible();
    expect(screen.container.querySelectorAll('[data-v2-item-type="subagent"]')).toHaveLength(2);

    await screen.rerender(
      <MessagesTimeline {...base} timelineEntries={list("completed", "Tuesday and Thursday.")} />,
    );
    const folded = screen.getByRole("button", { name: "2 checks done" });
    await expect.element(folded).toHaveAttribute("aria-expanded", "false");
    expect(screen.container.querySelectorAll('[data-v2-item-type="subagent"]')).toHaveLength(0);
    await folded.click();
    await expect.element(screen.getByText("Tuesday and Thursday.")).toBeVisible();

    await folded.click();
    await screen.rerender(
      <MessagesTimeline
        {...base}
        timelineEntries={list("failed", "The calendar did not answer.")}
      />,
    );
    await expect.element(screen.getByText("The calendar did not answer.")).toBeVisible();
  });
});
