import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@yunoo/client-runtime/environment";
import type { KnownBotMail, ThreadBotMail } from "@yunoo/client-runtime/state/botRequests";
import type { AskPlace } from "@yunoo/client-runtime/state/conversationAsks";
import { RuntimeRequestId, type ScopedThreadRef } from "@yunoo/contracts";
import * as Schema from "effect/Schema";

import { createStoredState } from "./stored-state";

/** Threads whose last known mail is kept: those read last. */
const MAX_REMEMBERED = 60;

/** Requests remembered per thread, the latest. */
const MAX_REMEMBERED_REQUESTS = 200;

/** Questions whose place is remembered per thread, the latest. */
const MAX_REMEMBERED_ASKS = 30;

/** What a thread showed of its mail, to lay it out the same at the next launch while it loads. */
const RememberedBotMail = Schema.Struct({
  requestIds: Schema.Array(Schema.String),
  requestByReply: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
  openQuestions: Schema.NullOr(Schema.Array(Schema.String)),
  /** The questions of its bots in the conversation, on a screen this wide. */
  asks: Schema.optionalKey(
    Schema.Struct({
      width: Schema.Number,
      places: Schema.Array(
        Schema.Struct({
          requestId: RuntimeRequestId,
          createdAt: Schema.String,
          height: Schema.Number,
        }),
      ),
    }),
  ),
});
type RememberedBotMail = typeof RememberedBotMail.Type;
const Remembered = Schema.Record(Schema.String, RememberedBotMail);

const NOTHING: RememberedBotMail = { requestIds: [], requestByReply: [], openQuestions: null };
const NO_PLACES: ReadonlyArray<AskPlace> = [];

const store = createStoredState<typeof Remembered.Type>({
  fileName: "bot-mail.json",
  empty: {},
  decode: Schema.decodeUnknownSync(Schema.fromJsonString(Remembered)),
});

export const loadRememberedBotMail = store.load;

const remember = (
  threadRef: ScopedThreadRef,
  change: (known: RememberedBotMail | undefined) => RememberedBotMail | undefined,
) =>
  store.update((state) => {
    const key = scopedThreadKey(threadRef);
    const { [key]: known, ...others } = state;
    const next = change(known);
    if (next === undefined || next === known) return state;
    return Object.fromEntries(
      [...Object.entries(others), [key, next] as const].slice(-MAX_REMEMBERED),
    );
  });

const useRemembered = (threadRef: ScopedThreadRef | null) =>
  useAtomValue(store.atom, (state) =>
    threadRef === null ? undefined : state[scopedThreadKey(threadRef)],
  );

/** What this thread last knew of its mail; null when it had none to remember. */
export function useRememberedBotMail(threadRef: ScopedThreadRef | null): KnownBotMail | null {
  const known = useRemembered(threadRef);
  return known === undefined
    ? null
    : {
        requestIds: new Set(known.requestIds),
        requestByReply: new Map(known.requestByReply),
        openQuestions: known.openQuestions === null ? null : new Set(known.openQuestions),
        answersInPlace: null,
      };
}

const same = (left: ReadonlyArray<string>, right: ReadonlyArray<string> | null) =>
  right !== null && left.length === right.length && left.every((id, index) => id === right[index]);

export const rememberBotMail = (threadRef: ScopedThreadRef, mail: ThreadBotMail) =>
  remember(threadRef, (known) => {
    if (mail.requestIds.size === 0 && !mail.wasAsked && known === undefined) return known;
    const requestIds = [...mail.requestIds].slice(-MAX_REMEMBERED_REQUESTS);
    const kept = new Set(requestIds);
    const requestByReply = [...mail.requestByReply].filter(([, id]) => kept.has(id));
    const openQuestions = [...mail.openQuestions].slice(-MAX_REMEMBERED_REQUESTS);
    if (
      known !== undefined &&
      same(requestIds, known.requestIds) &&
      same(openQuestions, known.openQuestions) &&
      same(requestByReply.flat(), known.requestByReply.flat())
    ) {
      return known;
    }
    return { ...known, requestIds, requestByReply, openQuestions };
  });

const askPlaces = (known: RememberedBotMail | undefined, width: number) =>
  known?.asks?.width === width ? known.asks.places : NO_PLACES;

/** Where the bots' questions stood on a screen this wide, to keep that place at the next launch. */
export const useRememberedAskPlaces = (threadRef: ScopedThreadRef | null, width: number) =>
  askPlaces(useRemembered(threadRef), width);

export const rememberAskPlace = (threadRef: ScopedThreadRef, width: number, place: AskPlace) =>
  remember(threadRef, (known = NOTHING) => {
    const places = askPlaces(known, width);
    if (places.some((one) => one.requestId === place.requestId && one.height === place.height)) {
      return known;
    }
    const others = places.filter(({ requestId }) => requestId !== place.requestId);
    return { ...known, asks: { width, places: [...others, place].slice(-MAX_REMEMBERED_ASKS) } };
  });

/** Forgets the places of the questions that are gone. */
export const keepAskPlaces = (
  threadRef: ScopedThreadRef,
  width: number,
  shown: ReadonlySet<string>,
) =>
  remember(threadRef, (known) => {
    const places = askPlaces(known, width);
    const left = places.filter(({ requestId }) => shown.has(requestId));
    return known === undefined || left.length === places.length
      ? known
      : { ...known, asks: { width, places: left } };
  });
