/**
 * What the floating view of each chat follows in a design: the hand of one bot at a time, and the
 * page it was on last. The window itself is the one of the floating browser. What moves with every
 * gesture is kept apart from it, so that a gesture draws the view again and not the chat.
 */
import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@yunoo/client-runtime/environment";
import { designAvailability } from "@yunoo/client-runtime/state/design-availability";
import type {
  DesignBotAtWork,
  DesignElementId,
  EnvironmentId,
  RunId,
  ScopedThreadRef,
  ThreadId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { create } from "zustand";

import { getClientSettings } from "~/hooks/useSettings";
import { resolveStorage } from "~/lib/storage";
import { DESIGN_MINI_PLAYER_SOURCE, usePreviewMiniPlayerStore } from "~/previewMiniPlayerStore";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "~/rightPanelLayout";
import { selectActiveRightPanelSurface, useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { accountStorage } from "~/signedOut";
import { designEnvironment } from "~/state/design";
import { environmentSummaries } from "~/state/presentation";
import { environmentServerConfigsAtom } from "~/state/server";

/** The hand a view follows, as it was last seen on a page. */
export interface FollowedHand extends Pick<
  DesignBotAtWork,
  "botId" | "threadId" | "elementId" | "gesture" | "count"
> {
  readonly pageId: DesignElementId;
}

interface DesignMiniView {
  /** The turn of the chat that the work is part of. */
  readonly runId: RunId;
  readonly hand: FollowedHand;
  /** When that bot last did something, in milliseconds. */
  readonly movedAt: number;
  /** Whether some bot of the chat is still at work. */
  readonly isWorking: boolean;
  /** The last time the server wanted the view in front. */
  readonly opened: number;
}

type ViewedHand = DesignBotAtWork & { readonly view: NonNullable<DesignBotAtWork["view"]> };

/** A bot that waits for its assistants keeps its hand: this long after, another one is followed. */
const IDLE_MS = 8_000;

/**
 * The view after the bots of a chat did something. One hand is followed for as long as it works, and
 * another only takes its place when it is shown on purpose.
 */
export function followHands(
  before: DesignMiniView | null,
  hands: ReadonlyArray<ViewedHand>,
  now: number,
): { readonly view: DesignMiniView | null; readonly comesInFront: boolean } {
  const latest = hands.toSorted((one, other) => other.count - one.count);
  const [last] = latest;
  if (last === undefined) {
    return { view: before && { ...before, isWorking: false }, comesInFront: false };
  }
  const { runId } = last.view;
  const isSameTurn = before?.runId === runId;
  const seen = isSameTurn ? before.opened : 0;
  const news = latest.filter(
    ({ view }) => view.runId === runId && (view.opened?.count ?? 0) > seen,
  );
  const opened = Math.max(seen, ...news.map(({ view }) => view.opened!.count));

  const mine = latest.find(({ threadId }) => threadId === before?.hand.threadId);
  const hasMoved = mine !== undefined && mine.count !== before?.hand.count;
  const isIdle = !hasMoved && now - (before?.movedAt ?? 0) > IDLE_MS;
  const wanted = news.find(({ view }) => view.opened!.isShown);
  const followed =
    wanted ??
    (mine !== undefined && isSameTurn && !isIdle ? mine : undefined) ??
    latest.find(({ view }) => view.pageId !== null) ??
    last;
  const { pageId } = followed.view;
  const { botId, threadId, elementId, gesture, count } = followed;
  const isSame = followed === mine && !hasMoved;
  // A saved color is on no page: the view stays where it was.
  const hand =
    pageId !== null && !isSame
      ? { botId, threadId, elementId, gesture, count, pageId }
      : before && (isSame ? before.hand : { ...before.hand, count });
  if (before !== null && hand === before.hand && before.isWorking && news.length === 0) {
    return { view: before, comesInFront: false };
  }
  return {
    view: hand && {
      runId,
      hand,
      movedAt: isSame ? (before?.movedAt ?? now) : now,
      isWorking: true,
      opened,
    },
    comesInFront: news.length > 0,
  };
}

const useViews = create<{ readonly byThreadKey: Readonly<Record<string, DesignMiniView>> }>()(
  () => ({ byThreadKey: {} }),
);

/** The hand to follow beside a chat, also once its work is over. */
export const useFollowedHand = (threadRef: ScopedThreadRef): FollowedHand | null =>
  useViews((state) => state.byThreadKey[scopedThreadKey(threadRef)]?.hand ?? null);

export const followedHand = (threadRef: ScopedThreadRef): FollowedHand | null =>
  useViews.getState().byThreadKey[scopedThreadKey(threadRef)]?.hand ?? null;

/** Whether some bot of the chat is still at work in a design. */
export const useIsDesignWorkBeside = (threadRef: ScopedThreadRef): boolean =>
  useViews((state) => state.byThreadKey[scopedThreadKey(threadRef)]?.isWorking === true);
export const isDesignWorkBeside = (threadRef: ScopedThreadRef): boolean =>
  useViews.getState().byThreadKey[scopedThreadKey(threadRef)]?.isWorking === true;

export function forgetDesignMiniView(threadRef: ScopedThreadRef) {
  const { [scopedThreadKey(threadRef)]: _, ...byThreadKey } = useViews.getState().byThreadKey;
  useViews.setState({ byThreadKey });
}

/** The turn whose view someone closed, for each chat, the oldest first. A reload keeps it closed. */
const STORAGE_KEY = "yunoo:design-mini-closed:v1";
const KEPT = 100;
const ClosedTurns = Schema.Array(Schema.Tuple([Schema.String, Schema.String]));
type ClosedTurns = typeof ClosedTurns.Type;
const decodeClosed = Schema.decodeSync(Schema.fromJsonString(ClosedTurns));
/** For a storage that is full or refused. */
let closedHere: ClosedTurns = [];
const storage = () => accountStorage(resolveStorage(window.localStorage));

function closedTurns(): ClosedTurns {
  try {
    const saved = storage().getItem(STORAGE_KEY);
    return typeof saved === "string" ? [...decodeClosed(saved), ...closedHere] : closedHere;
  } catch {
    return closedHere;
  }
}

/** Closed by hand, the view does not come back before the bot's next turn. */
export function closeDesignMiniView(threadRef: ScopedThreadRef) {
  const threadKey = scopedThreadKey(threadRef);
  usePreviewMiniPlayerStore.getState().close(threadRef);
  const view = useViews.getState().byThreadKey[threadKey];
  if (view === undefined) return;
  closedHere = [
    ...closedTurns().filter(([key]) => key !== threadKey),
    [threadKey, view.runId] as const,
  ].slice(-KEPT);
  try {
    void storage().setItem(STORAGE_KEY, JSON.stringify(closedHere));
  } catch {
    // It stays closed until the app is loaded again.
  }
}

const isClosed = (threadKey: string, runId: RunId) =>
  closedTurns().findLast(([key]) => key === threadKey)?.[1] === runId;

/** Whether the view may come over the chat by itself. */
export const mayFloatDesign = (threadRef: ScopedThreadRef): boolean => {
  const threadKey = scopedThreadKey(threadRef);
  const view = useViews.getState().byThreadKey[threadKey];
  return (
    view !== undefined &&
    getClientSettings().browserAutoShowFloatingPreview &&
    !window.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY).matches &&
    !isClosed(threadKey, view.runId)
  );
};

/** The bots of one server did something, or left. */
export function applyDesignBots(
  environmentId: EnvironmentId,
  bots: ReadonlyArray<DesignBotAtWork>,
  now = Date.now(),
) {
  const byChat = new Map<ThreadId, Array<ViewedHand>>();
  for (const bot of bots) {
    if (bot.view === undefined) continue;
    const hands = byChat.get(bot.view.threadId);
    if (hands === undefined) byChat.set(bot.view.threadId, [{ ...bot, view: bot.view }]);
    else hands.push({ ...bot, view: bot.view });
  }
  const { byThreadKey } = useViews.getState();
  const next = { ...byThreadKey };
  const inFront: Array<ScopedThreadRef> = [];
  for (const [threadId, hands] of byChat) {
    const threadRef = scopeThreadRef(environmentId, threadId);
    const threadKey = scopedThreadKey(threadRef);
    const { view, comesInFront } = followHands(byThreadKey[threadKey] ?? null, hands, now);
    if (view !== null) next[threadKey] = view;
    if (view !== null && comesInFront) inFront.push(threadRef);
  }
  for (const [threadKey, view] of Object.entries(byThreadKey)) {
    const threadRef = parseScopedThreadKey(threadKey);
    if (!view.isWorking || threadRef?.environmentId !== environmentId) continue;
    if (!byChat.has(threadRef.threadId)) next[threadKey] = { ...view, isWorking: false };
  }
  useViews.setState({ byThreadKey: next });
  for (const threadRef of inFront) {
    const beside = selectActiveRightPanelSurface(
      useRightPanelStore.getState().byThreadKey,
      threadRef,
    );
    if (beside?.kind === "design" || !mayFloatDesign(threadRef)) continue;
    usePreviewMiniPlayerStore.getState().open(threadRef, DESIGN_MINI_PLAYER_SOURCE);
  }
}

/** The bots at work in the designs of every connected server that tells where to show them. */
const botsAtWorkAtom = Atom.make((get) => {
  const configs = get(environmentServerConfigsAtom);
  return get(environmentSummaries.connectedEnvironmentIdsAtom).flatMap((environmentId) => {
    const config = configs.get(environmentId);
    if (
      config?.environment.capabilities.designPages !== true ||
      designAvailability(config) !== "on"
    ) {
      return [];
    }
    const bots = AsyncResult.getOrElse(
      get(designEnvironment.bots({ environmentId, input: {} })),
      () => null,
    );
    return bots === null ? [] : [{ environmentId, bots }];
  });
}).pipe(Atom.withLabel("design-mini-views:bots"));

/** Follows the bots in every chat: one in the background has its view when it is opened. */
export function startDesignMiniViews(): () => void {
  const last = new Map<EnvironmentId, ReadonlyArray<DesignBotAtWork>>();
  return appAtomRegistry.subscribe(
    botsAtWorkAtom,
    (servers) => {
      for (const { environmentId, bots } of servers) {
        if (last.get(environmentId) === bots) continue;
        last.set(environmentId, bots);
        applyDesignBots(environmentId, bots);
      }
      for (const environmentId of last.keys()) {
        if (servers.some((server) => server.environmentId === environmentId)) continue;
        last.delete(environmentId);
        applyDesignBots(environmentId, []);
      }
    },
    { immediate: true },
  );
}

export function resetDesignMiniViewsForTests() {
  closedHere = [];
  useViews.setState({ byThreadKey: {} });
}
