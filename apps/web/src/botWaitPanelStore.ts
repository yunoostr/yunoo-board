import { scopedThreadKey } from "@yunoo/client-runtime/environment";
import type { KnownBotMail, ThreadBotMail } from "@yunoo/client-runtime/state/botRequests";
import type { RuntimeRequestId, ScopedThreadRef } from "@yunoo/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage, type StateStorage } from "./lib/storage";

/** Threads whose panel stays collapsed; past this many, the ones collapsed first open again. */
const MAX_COLLAPSED = 200;

/** Threads whose last known mail is kept: those read last. */
const MAX_REMEMBERED = 60;

/** Requests remembered per thread, the latest: drafts share the browser's storage. */
const MAX_REMEMBERED_REQUESTS = 200;

/** Questions whose place is remembered per thread, the latest. */
const MAX_REMEMBERED_ASKS = 30;

/** What a thread showed of its mail, to lay it out the same after a reload while the mail loads. */
interface RememberedBotMail {
  readonly requestIds: ReadonlyArray<string>;
  readonly requestByReply: ReadonlyArray<readonly [string, string]>;
  /** Absent in what an older version stored, which knew nothing of them. */
  readonly openQuestions?: ReadonlyArray<string>;
  /** How many requests the panel showed. */
  readonly waits: number;
  /** What its rows took, open, on a screen this wide: text wraps with the width. */
  readonly height?: { readonly width: number; readonly rows: number };
  /** The questions of its bots in the conversation, on a screen this wide. */
  readonly asks?: { readonly width: number; readonly places: ReadonlyArray<AskPlace> };
}

/** The place a bot's question takes in the conversation of the thread that waits for it. */
export interface AskPlace {
  readonly requestId: RuntimeRequestId;
  readonly createdAt: string;
  readonly height: number;
}

interface BotWaitPanelStore {
  readonly remembered: Readonly<Record<string, RememberedBotMail>>;
  readonly remember: (key: string, change: Partial<RememberedBotMail>) => void;
  /**
   * The threads whose panel the person collapsed, each with what its bots asked the person then.
   * Anything asked since opens the panel again.
   */
  readonly collapsed: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly setCollapsed: (key: string, seen: ReadonlyArray<string> | null) => void;
}

/** The browser's storage, where a write that fails, as when it is full, is only a memory lost. */
function optionalStorage(): StateStorage {
  const storage = resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined);
  return {
    getItem: (name) => storage.getItem(name),
    setItem: (name, value) => {
      try {
        storage.setItem(name, value);
      } catch {
        // The panel works without it: at worst the text moves once on the next reload.
      }
    },
    removeItem: (name) => storage.removeItem(name),
  };
}

const useBotWaitPanelStore = create<BotWaitPanelStore>()(
  persist(
    (set) => ({
      remembered: {},
      remember: (key, change) =>
        set((state) => {
          const { [key]: known, ...others } = state.remembered;
          const next = { requestIds: [], requestByReply: [], waits: 0, ...known, ...change };
          return {
            remembered: Object.fromEntries(
              [...Object.entries(others), [key, next] as const].slice(-MAX_REMEMBERED),
            ),
          };
        }),
      collapsed: {},
      setCollapsed: (key, seen) =>
        set((state) => {
          const { [key]: _, ...others } = state.collapsed;
          return {
            collapsed:
              seen === null
                ? others
                : Object.fromEntries(
                    [...Object.entries(others), [key, seen] as const].slice(-MAX_COLLAPSED),
                  ),
          };
        }),
    }),
    {
      name: "yunoo:bot-wait-panel:v1",
      storage: createJSONStorage(optionalStorage),
    },
  ),
);

/** What the bots asked the person when they collapsed this thread's panel; null while it is open. */
export function useCollapsedBotWait(threadRef: ScopedThreadRef): ReadonlyArray<string> | null {
  return useBotWaitPanelStore((state) => state.collapsed[scopedThreadKey(threadRef)] ?? null);
}

export function collapseBotWait(threadRef: ScopedThreadRef, seen: ReadonlyArray<string>): void {
  useBotWaitPanelStore.getState().setCollapsed(scopedThreadKey(threadRef), seen);
}

export function expandBotWait(threadRef: ScopedThreadRef): void {
  useBotWaitPanelStore.getState().setCollapsed(scopedThreadKey(threadRef), null);
}

/** What this thread last knew of its mail; null when it had none to remember. */
export function useRememberedBotMail(threadRef: ScopedThreadRef | null): KnownBotMail | null {
  const known = useBotWaitPanelStore((state) =>
    threadRef === null ? undefined : state.remembered[scopedThreadKey(threadRef)],
  );
  return known === undefined
    ? null
    : {
        requestIds: new Set(known.requestIds),
        requestByReply: new Map(known.requestByReply),
        openQuestions: known.openQuestions === undefined ? null : new Set(known.openQuestions),
        answersInPlace: null,
      };
}

export function rememberBotMail(threadRef: ScopedThreadRef, mail: ThreadBotMail): void {
  const { remembered, remember } = useBotWaitPanelStore.getState();
  const key = scopedThreadKey(threadRef);
  if (mail.requestIds.size === 0 && !mail.wasAsked && remembered[key] === undefined) return;
  const requestIds = [...mail.requestIds].slice(-MAX_REMEMBERED_REQUESTS);
  const kept = new Set(requestIds);
  remember(key, {
    requestIds,
    requestByReply: [...mail.requestByReply].filter(([, requestId]) => kept.has(requestId)),
    openQuestions: [...mail.openQuestions].slice(-MAX_REMEMBERED_REQUESTS),
  });
}

export function useRememberedWaits(threadRef: ScopedThreadRef | null): number {
  return useBotWaitPanelStore((state) =>
    threadRef === null ? 0 : (state.remembered[scopedThreadKey(threadRef)]?.waits ?? 0),
  );
}

export function rememberWaits(threadRef: ScopedThreadRef, waits: number): void {
  const { remembered, remember } = useBotWaitPanelStore.getState();
  const key = scopedThreadKey(threadRef);
  if ((remembered[key]?.waits ?? 0) !== waits) remember(key, { waits });
}

/** What the panel's rows last took on a screen as wide as this one, to keep that place on a reload. */
export function useRememberedWaitHeight(threadRef: ScopedThreadRef): number | null {
  const height = useBotWaitPanelStore(
    (state) => state.remembered[scopedThreadKey(threadRef)]?.height,
  );
  return height !== undefined && height.width === window.innerWidth ? height.rows : null;
}

export function rememberWaitHeight(threadRef: ScopedThreadRef, rows: number): void {
  const { remembered, remember } = useBotWaitPanelStore.getState();
  const key = scopedThreadKey(threadRef);
  const width = window.innerWidth;
  const known = remembered[key]?.height;
  if (known?.rows === rows && known.width === width) return;
  remember(key, { height: { width, rows } });
}

const NO_PLACES: ReadonlyArray<AskPlace> = [];

const askPlaces = (known: RememberedBotMail | undefined) =>
  known?.asks?.width === window.innerWidth ? known.asks.places : NO_PLACES;

/** Where the bots' questions stood on a screen as wide as this one, to keep that place on a reload. */
export const useRememberedAskPlaces = (threadRef: ScopedThreadRef | null) =>
  useBotWaitPanelStore((state) =>
    threadRef === null ? NO_PLACES : askPlaces(state.remembered[scopedThreadKey(threadRef)]),
  );

export function rememberAskPlace(threadRef: ScopedThreadRef, place: AskPlace): void {
  const { remembered, remember } = useBotWaitPanelStore.getState();
  const key = scopedThreadKey(threadRef);
  const known = askPlaces(remembered[key]);
  if (known.some((one) => one.requestId === place.requestId && one.height === place.height)) return;
  const others = known.filter(({ requestId }) => requestId !== place.requestId);
  remember(key, {
    asks: { width: window.innerWidth, places: [...others, place].slice(-MAX_REMEMBERED_ASKS) },
  });
}

/** Forgets the places of the questions that are gone. */
export function keepAskPlaces(threadRef: ScopedThreadRef, shown: ReadonlySet<string>): void {
  const { remembered, remember } = useBotWaitPanelStore.getState();
  const key = scopedThreadKey(threadRef);
  const known = askPlaces(remembered[key]);
  const places = known.filter(({ requestId }) => shown.has(requestId));
  if (places.length < known.length) remember(key, { asks: { width: window.innerWidth, places } });
}
