import { useAtomValue } from "@effect/atom-react";
import type { BotAnswerDraft } from "@yunoo/client-runtime/state/botQuestion";
import type { OpenBotRequest } from "@yunoo/client-runtime/state/botRequestAtoms";
import { botWaitAsks } from "@yunoo/client-runtime/state/botWait";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "./atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "./preferences";
import { useAtomCommand } from "./use-atom-command";

/** What the person last did with a thread's panel. */
export interface WaitChoice {
  /** The requests it showed when they opened it: a later wait starts collapsed again. */
  readonly opened: ReadonlyArray<string>;
  /** What the bots asked when they closed it: anything asked since opens it. */
  readonly seen: ReadonlyArray<string>;
}

const NO_CHOICE: WaitChoice = { opened: [], seen: [] };

/** Collapsed until the person opens it, or a bot asks them something they have not seen here. */
export const isWaitOpen = (
  requests: ReadonlyArray<OpenBotRequest>,
  { opened, seen }: WaitChoice = NO_CHOICE,
) =>
  requests.some(({ message }) => opened.includes(message.id)) ||
  botWaitAsks(requests).some((ask) => !seen.includes(ask));

export const waitChoice = (requests: ReadonlyArray<OpenBotRequest>, open: boolean): WaitChoice => ({
  opened: open ? requests.map(({ message }) => message.id) : [],
  seen: open ? [] : botWaitAsks(requests),
});

const waitChoicesAtom = Atom.make<Readonly<Record<string, WaitChoice>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-bot-wait-choices"),
);

export const useWaitChoice = (threadKey: string) =>
  useAtomValue(waitChoicesAtom, (choices) => choices[threadKey]);

export const setWaitChoice = (threadKey: string, choice: WaitChoice) =>
  appAtomRegistry.update(waitChoicesAtom, (choices) => ({ ...choices, [threadKey]: choice }));

/** What was begun of an answer, by request: the panel can close, or another thread open. */
const answerDraftsAtom = Atom.make<Readonly<Record<string, BotAnswerDraft>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-bot-answer-drafts"),
);

export const useBotAnswerDraft = (requestId: string) =>
  useAtomValue(answerDraftsAtom, (drafts) => drafts[requestId]);

export const keepBotAnswerDraft = (requestId: string, draft: BotAnswerDraft) =>
  appAtomRegistry.update(answerDraftsAtom, (drafts) => ({ ...drafts, [requestId]: draft }));

/** The silent bots being relaunched or gone on without: closing the panel must not free the buttons. */
const silentActionsAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-bot-silent-actions"),
);

export const useSilentActionBusy = (messageId: string) =>
  useAtomValue(silentActionsAtom, (busy) => busy.has(messageId));

/** False when one is on its way for this request already; else runs it. */
export async function runSilentAction(messageId: string, run: () => Promise<void>) {
  if (appAtomRegistry.get(silentActionsAtom).has(messageId)) return;
  appAtomRegistry.update(silentActionsAtom, (busy) => new Set([...busy, messageId]));
  await run().finally(() =>
    appAtomRegistry.update(
      silentActionsAtom,
      (busy) => new Set([...busy].filter((id) => id !== messageId)),
    ),
  );
}

/** Threads known to wait for bots, the latest: past these, the panel's place is not kept. */
const MAX_REMEMBERED = 60;
/** Past this, a thread stops standing on what it last knew of its mail. */
const MAIL_LOAD_GRACE_MS = 5_000;

/**
 * Whether to keep the panel's place, empty: this thread waited for bots when it was last open, and
 * the mail that says whether it still does is loading. `waits` is null until that mail came.
 */
export function useWaitPlaceKept(threadKey: string, waits: boolean | null): boolean {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferences);
  const remembered = loaded && (preferences.value.threadsWaitingOnBots ?? []).includes(threadKey);
  const [late, setLate] = useState(false);
  const loading = waits === null;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timer, held while the mail loads
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setLate(true), MAIL_LOAD_GRACE_MS);
    return () => clearTimeout(timer);
  }, [loading]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- keeps this phone's storage in step with the server's mail, for the next launch
  useEffect(() => {
    if (!loaded || waits === null || waits === remembered) return;
    void save({
      transform: ({ threadsWaitingOnBots = [] }) => {
        const others = threadsWaitingOnBots.filter((key) => key !== threadKey);
        return {
          threadsWaitingOnBots: waits ? [...others, threadKey].slice(-MAX_REMEMBERED) : others,
        };
      },
    });
  }, [loaded, remembered, save, threadKey, waits]);
  return loading && remembered && !late;
}
