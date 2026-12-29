import { useAtomValue } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@yunoo/client-runtime/environment";
import {
  type BotTaskState,
  botRequestsFrom,
  botTaskState,
  sameThreadBotMail,
  type ThreadBotMail,
  threadBotMail,
  type TrackedBotRequest,
} from "@yunoo/client-runtime/state/botRequests";
import type { InboxQuestionItem, RuntimeRequestId, ScopedThreadRef } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useState } from "react";

import { rememberBotMail, useRememberedBotMail } from "../botWaitPanelStore";
import { botEnvironment, botMailEnvironment } from "./bots";
import { inboxEnvironment } from "./inbox";
import { environmentQueryDataAtom } from "./query";
import { environmentShell } from "./shell";
import { environmentThreadShells } from "./threads";

const mailAtom = (environmentId: ScopedThreadRef["environmentId"]) =>
  environmentQueryDataAtom(botMailEnvironment.list({ environmentId, input: {} }));

const threadBotMailAtom = Atom.family((key: string) =>
  Atom.make((get): ThreadBotMail | null => {
    const ref = parseScopedThreadKey(key);
    const messages = ref === null ? null : get(mailAtom(ref.environmentId));
    return ref === null || messages === null ? null : threadBotMail(messages, ref.threadId);
  }).pipe(
    // Mail between other threads must not lay this one's conversation out again.
    Atom.withEquality<ThreadBotMail | null>(
      (left, right) =>
        left === right || (left !== null && right !== null && sameThreadBotMail(left, right)),
    ),
    Atom.withLabel(`web-thread-bot-mail:${key}`),
  ),
);

/** Whether the server's mail came: neither while it loads, nor when it never did. */
export function useBotMailArrived(threadRef: ScopedThreadRef): boolean {
  return useAtomValue(mailAtom(threadRef.environmentId), (messages) => messages !== null);
}

const NO_BOT_MAIL_ATOM = Atom.make<ThreadBotMail | null>(null);

const NO_MAIL_RESULT_ATOM = Atom.make(AsyncResult.initial<never, never>(false));
/** Past this, a thread stops standing on what it last knew of its mail. */
const MAIL_LOAD_GRACE_MS = 5_000;

/** Whether the mail is about to come, as in the first moments after a reload. */
export function useBotMailLoading(threadRef: ScopedThreadRef | null): boolean {
  const initial = useAtomValue(
    threadRef === null
      ? NO_MAIL_RESULT_ATOM
      : botMailEnvironment.list({ environmentId: threadRef.environmentId, input: {} }),
    AsyncResult.isInitial,
  );
  return useWithinLoadGrace(threadRef !== null && initial);
}

function useWithinLoadGrace(loading: boolean): boolean {
  const [late, setLate] = useState(false);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timer, held while the mail loads
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setLate(true), MAIL_LOAD_GRACE_MS);
    return () => clearTimeout(timer);
  }, [loading]);
  return loading && !late;
}

/**
 * Which messages of a thread are requests to bots and replies to them. While the mail loads, what
 * the thread last knew of it, so the conversation does not move once it comes; null without either.
 */
export function useThreadBotMail(threadRef: ScopedThreadRef | null): ThreadBotMail | null {
  const mail = useAtomValue(
    threadRef === null ? NO_BOT_MAIL_ATOM : threadBotMailAtom(scopedThreadKey(threadRef)),
  );
  const remembered = useRememberedBotMail(threadRef);
  const loading = useBotMailLoading(threadRef);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- keeps the browser's storage in step with the server's mail, for the next reload
  useEffect(() => {
    if (threadRef !== null && mail !== null) rememberBotMail(threadRef, mail);
  }, [threadRef, mail]);
  return mail ?? (loading ? remembered : null);
}

export interface OpenBotRequest extends TrackedBotRequest {
  /** What its bot asks the person, while it does: a new request has a new key. */
  readonly needsYou: string | null;
  /** When it asked, to keep the question on screen in its place when another bot asks. */
  readonly askedAt: number | null;
  /** The request its task waits on, when it is a question the person may answer from here. */
  readonly questionId: RuntimeRequestId | null;
  /** The last sign of life of its task, once the server finds it went quiet. */
  readonly silentSince: string | null;
}

const NOTHING_ASKED = { needsYou: null, askedAt: null, questionId: null, silentSince: null };

const NO_REQUESTS: ReadonlyArray<OpenBotRequest> = [];

const endOf = (task: BotTaskState | null) =>
  task?.kind === "stopped" || task?.kind === "closed" ? task.at : null;

const sameTask = (left: BotTaskState | null, right: BotTaskState | null) =>
  left?.kind === right?.kind && endOf(left) === endOf(right);

const sameRequests = (left: ReadonlyArray<OpenBotRequest>, right: ReadonlyArray<OpenBotRequest>) =>
  left.length === right.length &&
  left.every((request, index) => {
    const other = right[index]!;
    return (
      request.message === other.message &&
      request.reply === other.reply &&
      request.outcome === other.outcome &&
      request.needsYou === other.needsYou &&
      request.silentSince === other.silentSince &&
      sameTask(request.task, other.task)
    );
  });

/** What a thread asked other bots, with what each open request's task is doing now. */
const botRequestsAtom = Atom.family((key: string) =>
  Atom.make((get): ReadonlyArray<OpenBotRequest> => {
    const ref = parseScopedThreadKey(key);
    const messages = ref === null ? null : get(mailAtom(ref.environmentId));
    if (ref === null || messages === null) return NO_REQUESTS;
    const { environmentId } = ref;
    const requests = botRequestsFrom(messages, ref.threadId);
    if (requests.length === 0) return NO_REQUESTS;
    const live = get(environmentShell.statusAtom(environmentId)) === "live";
    const bots = get(environmentQueryDataAtom(botEnvironment.list({ environmentId, input: {} })));
    const now = Date.now();
    let recheckAt = Infinity;
    const tracked = requests.map((request): OpenBotRequest => {
      if (request.outcome !== "waiting") return { ...request, task: null, ...NOTHING_ASKED };
      const { message } = request;
      // The server sends no reply to a bot that is gone.
      if (bots !== null && !bots.some((bot) => bot.id === message.fromBotId)) {
        return {
          ...request,
          task: { kind: "closed", at: message.createdAt },
          ...NOTHING_ASKED,
        };
      }
      const shell =
        message.toThreadId === null
          ? null
          : get(
              environmentThreadShells.quietThreadShellAtom(
                scopeThreadRef(environmentId, message.toThreadId),
              ),
            );
      const task = botTaskState(message, shell, live, now);
      if (task.kind === "ending") recheckAt = Math.min(recheckAt, task.until);
      const asks = task.kind === "approval" || task.kind === "input";
      const pending = asks ? (shell?.source.pendingRuntimeRequest ?? null) : null;
      return {
        ...request,
        task,
        needsYou: asks ? `${message.id}:${pending?.id ?? task.kind}` : null,
        askedAt: pending === null ? null : DateTime.toEpochMillis(pending.createdAt),
        questionId: task.kind === "input" ? (pending?.id ?? null) : null,
        // What a screen cut off from the server last heard says nothing of the task now.
        silentSince: live && task.kind === "working" ? (message.silentSince ?? null) : null,
      };
    });
    if (recheckAt !== Infinity) {
      const timer = setTimeout(() => get.refreshSelf(), recheckAt - now + 1);
      get.addFinalizer(() => clearTimeout(timer));
    }
    return tracked;
  }).pipe(
    Atom.withEquality<ReadonlyArray<OpenBotRequest>>(sameRequests),
    Atom.withLabel(`web-bot-requests:${key}`),
  ),
);

const NO_REQUESTS_ATOM = Atom.make(NO_REQUESTS);

export function useBotRequests(threadRef: ScopedThreadRef | null): ReadonlyArray<OpenBotRequest> {
  return useAtomValue(
    threadRef === null ? NO_REQUESTS_ATOM : botRequestsAtom(scopedThreadKey(threadRef)),
  );
}

const NO_QUESTION_ATOM = Atom.make<InboxQuestionItem | null>(null);
const botQuestionAtom = Atom.family((key: string) =>
  Atom.make((get): InboxQuestionItem | null => {
    const [environmentId, requestId] = JSON.parse(key) as [
      ScopedThreadRef["environmentId"],
      RuntimeRequestId,
    ];
    const inbox = get(
      environmentQueryDataAtom(inboxEnvironment.list({ environmentId, input: {} })),
    );
    const item = [...(inbox?.items ?? []), ...(inbox?.hidden ?? [])].find(
      (candidate) => candidate.kind === "question" && candidate.requestId === requestId,
    );
    return item?.kind === "question" && item.responseCapability === "live" ? item : null;
  }).pipe(Atom.withLabel(`web-bot-question:${key}`)),
);

/** The question a bot's task waits on, as the inbox has it; null for one only its task can show. */
export function useBotQuestion(
  environmentId: ScopedThreadRef["environmentId"],
  requestId: RuntimeRequestId | null,
): InboxQuestionItem | null {
  return useAtomValue(
    requestId === null
      ? NO_QUESTION_ATOM
      : botQuestionAtom(JSON.stringify([environmentId, requestId])),
  );
}

const NO_INBOX_RESULT_ATOM = Atom.make(AsyncResult.initial<never, never>(false));

/** Whether the inbox, which has the bots' questions, is about to come. */
export function useBotQuestionsLoading(
  environmentId: ScopedThreadRef["environmentId"],
  wanted: boolean,
): boolean {
  const initial = useAtomValue(
    wanted ? inboxEnvironment.list({ environmentId, input: {} }) : NO_INBOX_RESULT_ATOM,
    AsyncResult.isInitial,
  );
  return useWithinLoadGrace(wanted && initial);
}
