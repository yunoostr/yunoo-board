import type { LegendListRef } from "@legendapp/list/react";
import {
  BotId,
  EnvironmentId,
  MessageId,
  ProviderInstanceId,
  RUN_STOPPED_BY_USER_REASON,
  RunId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { createRef, type ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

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
              role: "Gardener of the docs, of the examples and of the guides of the whole team",
              permissions: "auto-accept-edits",
              updatedAt: "2026-12-29T10:00:00.000Z",
              picture: { kind: "yunoo", color: "#ef5da8", accessory: "beret" },
            },
          ],
  })) as never,
}));

import { MessagesTimeline } from "./MessagesTimeline";

type TimelineProps = ComponentProps<typeof MessagesTimeline>;
type Entry = TimelineProps["timelineEntries"][number];

const RUN = RunId.make("run-1");
const NOW = "2026-12-29T10:00:00.000Z";
const STARTED = DateTime.makeUnsafe(NOW);

function projected(fields: Record<string, unknown>, visibility = "local") {
  return {
    position: 0,
    visibility,
    sourceThreadId: "thread-1",
    sourceItemId: fields.id,
    item: {
      threadId: "thread-1",
      runId: RUN,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 0,
      title: null,
      startedAt: STARTED,
      completedAt: STARTED,
      updatedAt: STARTED,
      ...fields,
    },
  } as never;
}

const failure = (visibility = "local"): Entry => ({
  id: "error",
  kind: "work",
  createdAt: NOW,
  entry: {
    id: "error",
    createdAt: NOW,
    runId: RUN,
    label: "Provider error",
    tone: "error",
    itemType: "error",
    toolLifecycleStatus: "failed",
    projectedItem: projected(
      {
        id: "error",
        type: "error",
        status: "failed",
        failure: {
          class: "provider_error",
          message: "connect ECONNREFUSED 127.0.0.1:9",
          code: null,
          retryable: null,
        },
      },
      visibility,
    ),
  },
});

const stop: Entry = {
  id: "stop",
  kind: "event",
  createdAt: NOW,
  projectedItem: projected({
    id: "stop",
    type: "run_interrupt_result",
    status: "interrupted",
    message: RUN_STOPPED_BY_USER_REASON,
  }),
} as Entry;

const cancelledMessage = {
  id: "message",
  kind: "message",
  createdAt: NOW,
  message: {
    id: MessageId.make("message"),
    role: "user",
    text: "Fire the blue bowls next",
    runId: RUN,
    turnId: null,
    streaming: false,
    createdAt: NOW,
    updatedAt: NOW,
  },
  projectedItem: projected({
    id: "message",
    type: "user_message",
    status: "cancelled",
    messageId: MessageId.make("message"),
    text: "Fire the blue bowls next",
    attachments: [],
  }),
} as never as Entry;

const question = (answers: Record<string, unknown>): Entry => {
  const item = {
    id: "question",
    type: "user_input_request",
    status: "completed",
    requestId: "request",
    questions: [
      {
        id: "evening",
        header: "Evening",
        question: "Everyone answered.\nWhich evening do we keep?",
        options: [
          { label: "Thursday", description: "The room is free", value: "thu" },
          { label: "Tuesday", description: "The oven is taken", value: "tue" },
        ],
      },
      {
        id: "extras",
        header: "Extras",
        question: "Which extras?",
        multiSelect: true,
        options: [{ label: "Poster", description: "A3" }],
      },
    ],
  };
  return {
    id: "question",
    kind: "work",
    createdAt: NOW,
    entry: {
      id: "question",
      createdAt: NOW,
      runId: RUN,
      label: "Question",
      tone: "tool",
      itemType: "user_input_request",
      toolLifecycleStatus: "completed",
      questionAnswer: {
        requestId: "request",
        answers,
        attachmentsByQuestionId: {},
        questionTextById: {},
      } as never,
      projectedItem: projected(item),
    },
  };
};

const run = (status: "failed" | "interrupted", startedAt: DateTime.Utc | null) => ({
  id: RUN,
  ordinal: 1,
  providerInstanceId: ProviderInstanceId.make("codex"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt" },
  status,
  startedAt,
});

async function renderTimeline(
  entries: Entry[],
  props: Partial<TimelineProps> = {},
  locale?: string,
) {
  const container = document.createElement("div");
  container.style.cssText = "height: 900px; width: 800px; display: flex; flex-direction: column;";
  return render(
    <MessagesTimeline
      isWorking={false}
      listRef={createRef<LegendListRef | null>()}
      latestRun={null}
      turnDiffSummaries={[]}
      runs={[]}
      attempts={[]}
      botId={BotId.make("colette")}
      routeThreadKey={`environment-local:thread-${Math.random().toString(36).slice(2)}`}
      onOpenThread={() => {}}
      supportsConversationRollback={false}
      onRevertToTurnCount={() => {}}
      isRevertingCheckpoint={false}
      onImageExpand={() => {}}
      activeThreadEnvironmentId={EnvironmentId.make("environment-local")}
      markdownCwd={undefined}
      resolvedTheme="light"
      timestampFormat="locale"
      workspaceRoot={undefined}
      anchorMessageId={null}
      onAnchorReady={() => {}}
      onAnchorSizeChanged={() => {}}
      contentInsetEndAdjustment={0}
      emptyPlaceholderInset={0}
      liveFollowEnabled
      onIsAtEndChange={() => {}}
      timelineEntries={entries}
      {...props}
    />,
    { container, ...(locale === undefined ? {} : { locale }) },
  );
}

it("offers Retry for a message the agent never got, and keeps the technical message a click away", async () => {
  const onResumeRun = vi.fn();
  await using screen = await renderTimeline([failure()], {
    runs: [run("failed", null)],
    resumableRunId: RUN,
    onResumeRun,
  });
  await expect.element(screen.getByText("The agent could not start.")).toBeVisible();
  await expect.element(screen.getByText(/did not receive the message/)).toBeVisible();
  expect(screen.getByText(/ECONNREFUSED/).elements()).toEqual([]);

  const detail = screen.getByRole("button", { name: "See the detail" });
  await userEvent.click(detail);
  await expect.element(screen.getByText(/connect ECONNREFUSED 127.0.0.1:9/)).toBeVisible();
  const hide = screen.getByRole("button", { name: "Hide the detail" });
  await expect.element(hide).toHaveAttribute("aria-expanded", "true");
  await userEvent.click(hide);
  expect(screen.getByText(/ECONNREFUSED/).elements()).toEqual([]);

  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(onResumeRun).toHaveBeenCalledTimes(1);
});

it("offers no Retry once the agent had started, and says what to check", async () => {
  await using screen = await renderTimeline([failure()], {
    runs: [run("failed", STARTED)],
    resumableRunId: null,
    onResumeRun: vi.fn(),
  });
  await expect.element(screen.getByText("The work stopped because of an error.")).toBeVisible();
  await expect.element(screen.getByText(/check them before you ask again/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Retry" }).elements()).toEqual([]);
});

it("speaks of the work above only when there is some", async () => {
  const say = (id: string, role: "user" | "assistant"): Entry => ({
    id,
    kind: "message",
    createdAt: NOW,
    message: {
      id: MessageId.make(id),
      role,
      text: `Text of ${id}`,
      runId: RUN,
      createdAt: NOW,
      updatedAt: NOW,
      streaming: false,
    },
  });
  const failed = { runs: [run("failed", STARTED)] };
  {
    await using screen = await renderTimeline([say("ask", "user"), failure()], failed);
    await expect.element(screen.getByText(/Some actions may already be done/)).toBeVisible();
    expect(screen.getByText(/What is above is kept/).elements()).toEqual([]);
  }
  await using screen = await renderTimeline(
    [say("ask", "user"), say("reply", "assistant"), failure()],
    failed,
  );
  await expect.element(screen.getByText(/What is above is kept/)).toBeVisible();
});

it("doubts when a restart cut the first send", async () => {
  await using screen = await renderTimeline([failure()], {
    runs: [run("failed", null)],
    attempts: [{ runId: RUN, sendStartedAt: STARTED }],
    resumableRunId: null,
    onResumeRun: vi.fn(),
  });
  await expect.element(screen.getByText("The agent could not start.")).toBeVisible();
  await expect.element(screen.getByText(/may already have received the message/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Retry" }).elements()).toEqual([]);
});

it("offers no Retry on an error another thread wrote", async () => {
  await using screen = await renderTimeline([failure("inherited")], {
    runs: [run("failed", null)],
    resumableRunId: RUN,
    onResumeRun: vi.fn(),
  });
  await expect.element(screen.getByText("An error happened during the work.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Retry" }).elements()).toEqual([]);
});

it("says a stop calmly and offers to resume it", async () => {
  const onResumeRun = vi.fn();
  await using screen = await renderTimeline([stop], {
    runs: [run("interrupted", STARTED)],
    resumableRunId: RUN,
    onResumeRun,
  });
  await expect.element(screen.getByText("Work stopped at your request")).toBeVisible();
  expect(screen.getByRole("button", { name: "Retry" }).elements()).toEqual([]);
  await userEvent.click(screen.getByRole("button", { name: "Resume" }));
  expect(onResumeRun).toHaveBeenCalledTimes(1);
});

it("keeps an answered question in the thread, each answer under its question", async () => {
  await using screen = await renderTimeline([question({ evening: "thu", extras: [] })]);
  await expect.element(screen.getByText("Everyone answered.")).toBeVisible();
  const order = ["Which evening do we keep?", "Thursday", "Which extras?", "None selected"].map(
    (text) => screen.getByText(text, { exact: true }).element(),
  );
  for (const [index, element] of order.slice(1).entries()) {
    expect(order[index]!.compareDocumentPosition(element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  }
  expect(order[1]!.closest("[data-user-message-bubble]")).not.toBeNull();
  expect(order[0]!.closest("[data-user-message-bubble]")).toBeNull();
});

it("keeps the bubble of an answer whole at the edge of the column in the new design", async () => {
  using stack = new DisposableStack();
  document.documentElement.toggleAttribute("data-new-design", true);
  stack.defer(() => document.documentElement.removeAttribute("data-new-design"));
  await using screen = await renderTimeline([question({ evening: "thu", extras: [] })]);
  const answer = screen.getByText("Thursday", { exact: true });
  await expect.element(answer).toBeVisible();
  const bubble = answer.element().closest("[data-user-message-bubble]")!;
  const column = bubble.closest(".chat-content-lane")!;
  expect(bubble.getBoundingClientRect().right).toBeLessThanOrEqual(
    column.getBoundingClientRect().right,
  );
});

it("shows a created bot whole at the edge of the column, with its permissions in full", async () => {
  using stack = new DisposableStack();
  document.documentElement.toggleAttribute("data-new-design", true);
  stack.defer(() => document.documentElement.removeAttribute("data-new-design"));
  await using screen = await renderTimeline(
    [
      {
        id: "created",
        kind: "created-bot",
        createdAt: NOW,
        runId: RUN,
        bot: { botId: BotId.make("colette"), name: "Colette" },
      },
    ],
    {},
    "fr",
  );
  const permissions = screen.getByText("Accepter les modifications automatiquement");
  await expect.element(permissions).toBeVisible();
  const line = permissions.element();
  expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
  const card = line.closest("[data-created-bot]")!;
  const column = card.closest(".chat-content-lane")!;
  expect(card.getBoundingClientRect().left).toBeGreaterThanOrEqual(
    column.getBoundingClientRect().left,
  );
});

it("says in the reader's language that a waiting message was cancelled", async () => {
  await using screen = await renderTimeline([cancelledMessage], {}, "fr");
  await expect.element(screen.getByText("annulé", { exact: true })).toBeVisible();
  expect(screen.getByText("cancelled").query()).toBeNull();
});
