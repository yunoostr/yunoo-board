import { RegistryContext } from "@effect/atom-react";
import {
  EnvironmentId,
  MessageId,
  ThreadId,
  TurnItemId,
  type MessageReaction,
  type MessageReactionKind,
  type ResponseContextRecord,
} from "@yunoo/contracts";
import type { LegendListRef } from "@legendapp/list/react";
import { AsyncResult } from "effect/reactivity";
import * as Cause from "effect/Cause";
import { createRef, type ComponentProps } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { render } from "../../../test/render";
import { MessagesTimeline } from "./MessagesTimeline";

type TimelineProps = ComponentProps<typeof MessagesTimeline>;
type Entry = TimelineProps["timelineEntries"][number];

const sent = vi.hoisted(() => ({
  inputs: [] as Array<{ messageId: string; kind: string; reacted: boolean }>,
  answer: (() => new Promise(() => {})) as () => Promise<unknown>,
}));
vi.mock(import("@yunoo/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  runAtomCommand: ((_registry: never, _command: never, value: { input: never }) => {
    sent.inputs.push(value.input);
    return sent.answer();
  }) as never,
}));
type ReactionsByMessage = ReadonlyMap<MessageId, ReadonlyArray<MessageReaction>>;
const { messageReactionsAtom } = await vi.hoisted(async () => {
  const { Atom } = await import("effect/reactivity");
  const noReactions: ReactionsByMessage = new Map();
  return { messageReactionsAtom: Atom.keepAlive(Atom.make(noReactions)) };
});
vi.mock(import("../../state/threads"), async (original) => {
  const threads = await original();
  return {
    ...threads,
    environmentThreadDetails: {
      ...threads.environmentThreadDetails,
      messageReactionsAtom: () => messageReactionsAtom,
    },
  };
});
const quoted = vi.hoisted(() => ({
  held: true as boolean | null,
  threads: {} as Record<string, object>,
}));
vi.mock(import("./citationProcedure"), async (original) => ({
  ...(await original()),
  useMessageHeld: () => quoted.held,
}));
vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((atom: object | null) => ({
    data: atom === null ? null : quoted.threads,
    isSuccess: atom !== null,
  })) as never,
}));

const ENVIRONMENT_ID = EnvironmentId.make("environment-local");
const THREAD_ID = ThreadId.make("thread-reactions");
const CREATED_AT = "2026-03-17T19:12:28.000Z";

function message(
  role: "user" | "assistant",
  text: string,
  { sourceThreadId = THREAD_ID, ...fields }: Record<string, unknown> = {},
): Entry {
  const id = `${role}-1`;
  return {
    id,
    kind: "message",
    createdAt: CREATED_AT,
    message: {
      id: MessageId.make(id),
      role,
      text,
      runId: null,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      streaming: false,
      ...fields,
    },
    projectedItem: {
      position: 0,
      visibility: "local",
      sourceThreadId,
      sourceItemId: `item-${id}`,
      item: { id: `item-${id}`, type: `${role}_message`, status: "completed", runId: null },
    },
  } as never;
}

const reaction = (kind: MessageReactionKind): MessageReaction => ({
  kind,
  author: { type: "user" },
  reactedAt: CREATED_AT,
});

function setup() {
  sent.inputs = [];
  sent.answer = () => new Promise(() => {});
  quoted.held = true;
  quoted.threads = {};
  appAtomRegistry.set(messageReactionsAtom, new Map());
  return {
    receive: (messageId: string, ...kinds: ReadonlyArray<MessageReactionKind>) =>
      appAtomRegistry.set(
        messageReactionsAtom,
        new Map([[MessageId.make(messageId), kinds.map(reaction)]]),
      ),
  };
}

function timeline(entries: ReadonlyArray<Entry>, props: Partial<TimelineProps> = {}) {
  const container = document.createElement("div");
  container.style.cssText = "height: 800px; width: 700px; display: flex; flex-direction: column;";
  return render(
    <RegistryContext value={appAtomRegistry}>
      <MessagesTimeline
        isWorking={false}
        listRef={createRef<LegendListRef | null>()}
        latestRun={null}
        turnDiffSummaries={[]}
        runs={[]}
        routeThreadKey={`${ENVIRONMENT_ID}:${THREAD_ID}`}
        onOpenThread={() => {}}
        onForkFromRun={async () => {}}
        supportsConversationRollback={false}
        onRevertToTurnCount={() => {}}
        isRevertingCheckpoint={false}
        onImageExpand={() => {}}
        activeThreadEnvironmentId={ENVIRONMENT_ID}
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
        canOperateThread
        canReact
        canReplyToOwnMessages
        timelineEntries={entries as Entry[]}
        {...props}
      />
    </RegistryContext>,
    { container },
  );
}

/** Where every row stands, and every control in it. */
const places = (container: HTMLElement) =>
  [...container.querySelectorAll("[data-timeline-row-id], [data-timeline-row-id] button")].map(
    (element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return [left, top, width, height].map(Math.round).join(" ");
    },
  );

describe("message reactions", () => {
  it("shows a pick at once, in the place of the button, and moves nothing", async () => {
    setup();
    await using screen = await timeline([
      message("user", "Which day?"),
      message("assistant", "Thursday."),
    ]);
    const react = screen.getByRole("button", { name: "React to this message" });
    await expect.element(react.nth(1)).toBeVisible();
    const before = places(screen.container);
    await react.nth(1).click();
    await page.getByRole("button", { name: "Heart", exact: true }).click();

    await expect.element(screen.getByRole("button", { name: "Reactions: Heart" })).toBeVisible();
    expect(places(screen.container)).toEqual(before);
    expect(sent.inputs).toEqual([
      { threadId: THREAD_ID, messageId: "assistant-1", kind: "heart", reacted: true },
    ]);

    // The server has not answered yet, and the second click still takes it off.
    await screen.getByRole("button", { name: "Reactions: Heart" }).click();
    await page.getByRole("button", { name: "Heart", exact: true }).click();
    await expect.element(react.nth(1)).toBeVisible();
    expect(sent.inputs.at(-1)).toMatchObject({ kind: "heart", reacted: false });
    expect(places(screen.container)).toEqual(before);
  });

  it("shows a reaction from another device over the bubble without moving a row", async () => {
    const { receive } = setup();
    await using screen = await timeline([
      message("user", "Which day?"),
      message("assistant", "Thursday."),
    ]);
    await expect.element(screen.getByText("Thursday.")).toBeVisible();
    const rows = () =>
      [...screen.container.querySelectorAll("[data-timeline-row-id]")].map((row) => {
        const { top, height } = row.getBoundingClientRect();
        return [top, height];
      });
    const before = rows();
    receive("user-1", "thumbs_up", "party");
    await expect
      .element(screen.getByRole("button", { name: "Reactions: Thumbs up, Party" }))
      .toBeVisible();
    expect(rows()).toEqual(before);
  });

  it("takes a refused pick back and says so", async () => {
    setup();
    sent.answer = async () => AsyncResult.failure(Cause.fail(new Error("Thread moved.")));
    await using screen = await timeline([message("user", "Which day?")]);
    await screen.getByRole("button", { name: "React to this message" }).click();
    await page.getByRole("button", { name: "Laugh", exact: true }).click();
    await vi.waitFor(() => expect(sent.inputs).toHaveLength(1));
    await expect
      .element(screen.getByRole("button", { name: "Reactions: Laugh" }))
      .not.toBeInTheDocument();
  });

  it("only shows reactions where none can be left", async () => {
    const { receive } = setup();
    await using screen = await timeline([message("user", "Which day?")], {
      canOperateThread: false,
      canReact: false,
      onReplyToResponse: () => true,
    });
    receive("user-1", "thinking");
    await expect.element(screen.getByRole("img", { name: "Reactions: Thinking" })).toBeVisible();
    expect(screen.getByRole("button", { name: /react|reply/i }).elements()).toEqual([]);
  });

  it("offers none on a message a fork inherited", async () => {
    setup();
    await using screen = await timeline([
      message("user", "Which day?", { sourceThreadId: "thread-parent" }),
    ]);
    await expect.element(screen.getByText("Which day?")).toBeVisible();
    expect(screen.getByRole("button", { name: "React to this message" }).elements()).toEqual([]);
  });
});

describe("message quotes", () => {
  const record = (fields: Partial<ResponseContextRecord["citation"]> = {}, role?: "user") =>
    ({
      version: 1,
      kind: "response",
      contextId: "response_quoted",
      label: "24 euros a session",
      itemId: TurnItemId.make("item-quoted"),
      ...(role ? { role } : {}),
      citation: {
        version: 1,
        environmentId: ENVIRONMENT_ID,
        threadId: THREAD_ID,
        messageId: MessageId.make("quoted"),
        text: "24 euros a session",
        start: 0,
        end: 18,
        prefix: "",
        suffix: "",
        ...fields,
      },
    }) as ResponseContextRecord;
  const reply = (quote: ResponseContextRecord) =>
    message(
      "user",
      "[24 euros a session](yunoo-context://v1/response/response_quoted) And students?",
      {
        context: { version: 1, records: [quote] },
      },
    );
  const link = /^Go to the message this replies to/;

  it("leads to a message of the thread, and quotes your own words back without the quote", async () => {
    setup();
    const onReplyToResponse = vi.fn(() => true);
    await using screen = await timeline([reply(record())], { onReplyToResponse });
    await expect
      .element(screen.getByRole("link", { name: link }).getByText("Yunoo", { exact: true }))
      .toBeVisible();
    await screen.getByRole("button", { name: "Reply to this message" }).click();
    expect(onReplyToResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        role: "user",
        itemId: "item-user-1",
        citation: expect.objectContaining({ messageId: "user-1", text: "And students?" }),
      }),
    );
  });

  it("keeps the words of a message that is gone, with no link", async () => {
    setup();
    quoted.held = false;
    await using screen = await timeline([reply(record({}, "user"))]);
    await expect.element(screen.getByText("This message is no longer here")).toBeVisible();
    await expect.element(screen.getByText("24 euros a session")).toBeVisible();
    expect(screen.getByRole("link", { name: link }).elements()).toEqual([]);
  });

  it("finds the copy of the message in a copied thread", async () => {
    setup();
    await using screen = await timeline([
      reply(record({ threadId: ThreadId.make("thread-parent") })),
    ]);
    await expect
      .element(screen.getByRole("link", { name: link }))
      .toHaveAttribute("href", expect.stringContaining(`/${THREAD_ID}`));
    expect(screen.getByText("From another conversation").elements()).toEqual([]);
  });

  it("says a message comes from another conversation, and when that one was deleted", async () => {
    setup();
    quoted.held = false;
    const elsewhere = ThreadId.make("thread-elsewhere");
    quoted.threads = { [elsewhere]: { title: "Prices" } };
    await using screen = await timeline([reply(record({ threadId: elsewhere }))]);
    await expect
      .element(screen.getByRole("link", { name: link }).getByText("From another conversation"))
      .toBeVisible();
    quoted.threads = {};
    await using deleted = await timeline([reply(record({ threadId: elsewhere }))]);
    await expect.element(deleted.getByText("This message is no longer here")).toBeVisible();
    expect(deleted.getByRole("link", { name: link }).elements()).toEqual([]);
  });
});
