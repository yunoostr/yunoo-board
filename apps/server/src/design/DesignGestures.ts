/**
 * Which bots are at work in a design, and what each does there, for the cursors on screen and the
 * view beside the chat. Kept in memory only: after a restart no bot is at work until it touches a
 * design again. What stays of the work in the chat is a card for each page.
 */
import type {
  BotId,
  DesignBotAtWork,
  DesignBotView,
  DesignElementId,
  DesignGestureKind,
  OrchestrationV2DomainEvent,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import * as ShownCards from "../orchestration-v2/ShownCards.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";

export interface DesignGesture {
  readonly botId: BotId;
  /** The thread it works from, whose file holds the element. */
  readonly threadId: ThreadId;
  readonly elementId: DesignElementId;
  /**
   * `point`: it looks at the element. `draw`: it just placed it. `write`: it changed its text.
   * `move`: it changed its place. `grab`: it changed something else, or deleted it.
   * `show`: it wants the user to look at it.
   */
  readonly gesture: DesignGestureKind;
  /** The page the element is on, or null for what is on none, and for a page it deleted. */
  readonly page: { readonly id: DesignElementId; readonly name: string } | null;
}

export class DesignGestures extends Context.Service<
  DesignGestures,
  {
    /** A bot never waits for its cursor, only for the card of a page it had not touched yet. */
    readonly made: (gesture: DesignGesture) => Effect.Effect<void>;
    /** The bots at work now, then again at each change. A slow reader gets only the latest. */
    readonly atWork: Stream.Stream<ReadonlyArray<DesignBotAtWork>>;
  }
>()("yunoo/design/DesignGestures") {}

/** A background subagent outlives its bot's turn, and nothing tells when it is done. */
const KEPT_WITHOUT_A_TURN = "20 seconds";

/** The bot of this event's thread has stopped working, or was told to, or waits for a person. */
const endsWork = (event: OrchestrationV2DomainEvent): boolean => {
  switch (event.type) {
    case "run.updated":
      return ThreadManagementService.isTerminalRunStatus(event.payload.status);
    case "turn-item.updated":
      // Cancelled, it is an earlier Stop that a retry takes back.
      return event.payload.type === "run_interrupt_request" && event.payload.status === "completed";
    case "runtime-request.updated":
      return event.payload.status === "pending";
    case "thread.deleted":
      return true;
    default:
      return false;
  }
};

/** More than an assistant of an assistant of an assistant is a loop. */
const DEEPEST_ASSISTANT = 8;

/** What the bot of a chat, with its assistants, did in one turn. */
interface TurnWork {
  readonly runId: RunId;
  /** The pages it changed or showed. */
  readonly pages: Set<DesignElementId>;
  /** The card of each, as it was last written. */
  readonly cards: Map<
    DesignElementId,
    { readonly name: string; readonly element?: DesignElementId }
  >;
  /** When each thread last brought the view in front. */
  readonly opened: Map<ThreadId, NonNullable<DesignBotView["opened"]>>;
}

const make = Effect.gen(function* () {
  const cards = yield* ShownCards.ShownCards;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const bots = new Map<ThreadId, DesignBotAtWork>();
  /** By the chat the work shows beside: its last turn that drew. */
  const turns = new Map<ThreadId, TurnWork>();
  const changed = yield* PubSub.sliding<void>(1);
  const checks = yield* FiberMap.make<ThreadId>();
  const runCheck = yield* FiberMap.runtime(checks)();
  let count = 0;

  const tell = Effect.asVoid(PubSub.publish(changed, undefined));
  const leave = (threadId: ThreadId) =>
    Effect.suspend(() => (bots.delete(threadId) ? tell : Effect.void));

  /** The turn may have ended just before the gesture came: no event will tell. */
  const leaveWithoutATurn = Effect.fnUntraced(function* (threadId: ThreadId) {
    const shell = yield* threads
      .getThreadShell(threadId)
      .pipe(Effect.catchCause(() => Effect.succeed(null)));
    if (shell !== null && shell.activeRunId !== null) return;
    yield* Effect.sleep(KEPT_WITHOUT_A_TURN);
    yield* leave(threadId);
  });

  /**
   * The chat a thread works for, and the turn it is in: that of the bot which started it as an
   * assistant, or its own.
   */
  const chatOf = Effect.fnUntraced(function* (threadId: ThreadId) {
    let shell = yield* threads.getThreadShell(threadId);
    for (let depth = 0; shell !== null && depth < DEEPEST_ASSISTANT; depth++) {
      const { parentThreadId, relationshipToParent } = shell.lineage;
      if (relationshipToParent !== "subagent" || parentThreadId === null) break;
      const parent = yield* threads.getThreadShell(parentThreadId);
      if (parent === null || parent.botId !== shell.botId) break;
      shell = parent;
    }
    const runId = shell?.activeRunId ?? shell?.latestRunId ?? null;
    return shell === null || runId === null ? null : { threadId: shell.id, runId };
  });

  const turnOf = (chat: { readonly threadId: ThreadId; readonly runId: RunId }): TurnWork => {
    const known = turns.get(chat.threadId);
    if (known?.runId === chat.runId) return known;
    const turn: TurnWork = {
      runId: chat.runId,
      pages: new Set(),
      cards: new Map(),
      opened: new Map(),
    };
    turns.set(chat.threadId, turn);
    return turn;
  };

  yield* forkParked(
    Stream.runForEach(threads.streamDomainEvents, (event) => {
      if (event.type === "thread.deleted") turns.delete(event.threadId);
      return bots.has(event.threadId) && endsWork(event) ? leave(event.threadId) : Effect.void;
    }).pipe(
      // Without these events nobody would leave.
      Effect.tapCause((cause) =>
        Effect.logWarning("the bots' design cursors lost the thread events", { cause }).pipe(
          Effect.andThen(Effect.sync(() => bots.clear())),
          Effect.andThen(tell),
        ),
      ),
      Effect.retry(Schedule.spaced("5 seconds")),
    ),
  );

  return DesignGestures.of({
    made: Effect.fn("DesignGestures.made")(function* ({
      botId,
      threadId,
      elementId,
      gesture,
      page,
    }) {
      const chat = yield* chatOf(threadId).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("the chat of a bot's design was not found", { cause }).pipe(
            Effect.as(null),
          ),
        ),
      );
      const mine = { botId, threadId, elementId, gesture, count: ++count };
      const turn = chat === null ? null : turnOf(chat);
      const isShown = gesture === "show";
      if (turn !== null && page !== null && gesture !== "point") {
        if (isShown || !turn.pages.has(page.id)) {
          turn.opened.set(threadId, { count: mine.count, isShown, elementId });
        }
        turn.pages.add(page.id);
      }
      bots.set(threadId, {
        ...mine,
        ...(chat !== null &&
          turn !== null && {
            view: {
              threadId: chat.threadId,
              runId: chat.runId,
              pageId: page?.id ?? null,
              opened: turn.opened.get(threadId) ?? null,
            },
          }),
      });
      // Each gesture starts the wait of a background subagent over.
      runCheck(threadId, leaveWithoutATurn(threadId));
      yield* tell;

      if (chat === null || turn === null || page === null || gesture === "point") return;
      const card = turn.cards.get(page.id);
      // A page shown whole leads to the page, and a stroke leaves what was shown.
      const element = !isShown ? card?.element : elementId === page.id ? undefined : elementId;
      if (card !== undefined && card.name === page.name && card.element === element) return;
      turn.cards.set(page.id, { name: page.name, ...(element !== undefined && { element }) });
      const isWritten = yield* cards.write({
        threadId: chat.threadId,
        runId: chat.runId,
        key: `design:${page.id}`,
        name: page.name,
        target: {
          tool: "design",
          threadId,
          pageId: page.id,
          ...(element !== undefined && { elementId: element }),
        },
      });
      // The next stroke on this page tries again.
      if (!isWritten) turn.cards.delete(page.id);
    }),
    atWork: Stream.unwrap(
      Effect.gen(function* () {
        const changes = yield* PubSub.subscribe(changed);
        return Stream.concat(Stream.succeed(undefined), Stream.fromSubscription(changes)).pipe(
          Stream.map(() => [...bots.values()]),
        );
      }),
    ),
  });
});

export const layer = Layer.effect(DesignGestures, make);
