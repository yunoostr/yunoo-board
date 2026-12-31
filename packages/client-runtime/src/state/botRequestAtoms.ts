// @effect-diagnostics globalTimers:off globalDate:off - The state of a task is read in an atom, outside an Effect runtime.
import type {
  Bot,
  BotId,
  BotMessage,
  EnvironmentId,
  InboxApprovalItem,
  InboxQuestionItem,
  RuntimeRequestId,
  ScopedThreadRef,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";

import { parseScopedThreadKey, scopedThreadKey, scopeThreadRef } from "../environment/scoped.ts";
import {
  type BotTaskState,
  botRequestsFrom,
  botTaskState,
  isStillWaiting,
  sameThreadBotMail,
  type ThreadBotMail,
  threadBotMail,
  type TrackedBotRequest,
} from "./botRequests.ts";
import type { InboxState } from "./inbox.ts";
import type { EnvironmentThreadShell } from "./models.ts";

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

/**
 * What a bot a thread waits for asks the person: a question, open or answered, or an approval still
 * waiting. Its conversation shows it where it came.
 */
export interface BotAsk {
  readonly botId: BotId;
  readonly item: InboxQuestionItem | InboxApprovalItem;
}

const NOTHING_ASKED = { needsYou: null, askedAt: null, questionId: null, silentSince: null };

const NO_REQUESTS: ReadonlyArray<OpenBotRequest> = [];
const NO_ASKS: ReadonlyArray<BotAsk> = [];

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

const NO_BOT_MAIL_ATOM = Atom.make<ThreadBotMail | null>(null);
const NO_REQUESTS_ATOM = Atom.make(NO_REQUESTS);
const NO_ASKS_ATOM = Atom.make(NO_ASKS);
const NO_QUESTION_ATOM = Atom.make<InboxQuestionItem | null>(null);

/** What threads asked other bots, from the lists an app already holds; null is a list not here yet. */
export function createBotRequestAtoms(input: {
  readonly label: string;
  readonly mailAtom: (environmentId: EnvironmentId) => Atom.Atom<ReadonlyArray<BotMessage> | null>;
  readonly botsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<ReadonlyArray<Pick<Bot, "id">> | null>;
  readonly inboxAtom: (environmentId: EnvironmentId) => Atom.Atom<InboxState | null>;
  readonly shellStatusAtom: (environmentId: EnvironmentId) => Atom.Atom<string>;
  readonly threadShellAtom: (ref: ScopedThreadRef) => Atom.Atom<EnvironmentThreadShell | null>;
}) {
  const threadBotMailFamily = Atom.family((key: string) =>
    Atom.make((get): ThreadBotMail | null => {
      const ref = parseScopedThreadKey(key);
      const messages = ref === null ? null : get(input.mailAtom(ref.environmentId));
      return ref === null || messages === null ? null : threadBotMail(messages, ref.threadId);
    }).pipe(
      // Mail between other threads must not lay this one's conversation out again.
      Atom.withEquality<ThreadBotMail | null>(
        (left, right) =>
          left === right || (left !== null && right !== null && sameThreadBotMail(left, right)),
      ),
      Atom.withLabel(`${input.label}-thread-bot-mail:${key}`),
    ),
  );

  const botRequestsFamily = Atom.family((key: string) =>
    Atom.make((get): ReadonlyArray<OpenBotRequest> => {
      const ref = parseScopedThreadKey(key);
      const messages = ref === null ? null : get(input.mailAtom(ref.environmentId));
      if (ref === null || messages === null) return NO_REQUESTS;
      const { environmentId } = ref;
      const requests = botRequestsFrom(messages, ref.threadId);
      if (requests.length === 0) return NO_REQUESTS;
      const live = get(input.shellStatusAtom(environmentId)) === "live";
      const bots = get(input.botsAtom(environmentId));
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
            : get(input.threadShellAtom(scopeThreadRef(environmentId, message.toThreadId)));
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
      Atom.withLabel(`${input.label}-bot-requests:${key}`),
    ),
  );

  const botQuestionFamily = Atom.family((key: string) =>
    Atom.make((get): InboxQuestionItem | null => {
      const [environmentId, requestId] = JSON.parse(key) as [EnvironmentId, RuntimeRequestId];
      const inbox = get(input.inboxAtom(environmentId));
      const item = [...(inbox?.items ?? []), ...(inbox?.hidden ?? [])].find(
        (candidate) => candidate.kind === "question" && candidate.requestId === requestId,
      );
      return item?.kind === "question" && item.responseCapability === "live" ? item : null;
    }).pipe(Atom.withLabel(`${input.label}-bot-question:${key}`)),
  );

  const botAsksFamily = Atom.family((key: string) =>
    Atom.make((get): ReadonlyArray<BotAsk> => {
      const ref = parseScopedThreadKey(key);
      const requests = get(botRequestsFamily(key));
      if (ref === null || requests.length === 0) return NO_ASKS;
      const inbox = get(input.inboxAtom(ref.environmentId));
      const asks = [...(inbox?.items ?? []), ...(inbox?.hidden ?? [])].flatMap(
        (item): ReadonlyArray<BotAsk> => {
          if (item.kind !== "question" && item.kind !== "approval") return [];
          const request = requests.findLast(
            ({ message }) =>
              message.toThreadId === item.threadId && message.createdAt <= item.createdAt,
          );
          if (request === undefined) return [];
          const shown =
            item.doneAt === null
              ? isStillWaiting(request) &&
                (item.kind === "approval" || item.responseCapability === "live")
              : item.kind === "question" && item.outcome === "answered";
          return shown ? [{ botId: request.message.toBotId, item }] : [];
        },
      );
      return asks.length === 0
        ? NO_ASKS
        : asks.sort((left, right) => left.item.createdAt.localeCompare(right.item.createdAt));
    }).pipe(
      Atom.withEquality<ReadonlyArray<BotAsk>>(
        (left, right) =>
          left.length === right.length &&
          left.every(
            ({ botId, item }, index) =>
              botId === right[index]!.botId && item === right[index]!.item,
          ),
      ),
      Atom.withLabel(`${input.label}-bot-asks:${key}`),
    ),
  );

  return {
    /** Which messages of a thread are requests to bots and replies to them; null until the mail came. */
    threadBotMailAtom: (ref: ScopedThreadRef | null) =>
      ref === null ? NO_BOT_MAIL_ATOM : threadBotMailFamily(scopedThreadKey(ref)),
    /** What a thread asked other bots, with what each open request's task is doing now. */
    botRequestsAtom: (ref: ScopedThreadRef | null) =>
      ref === null ? NO_REQUESTS_ATOM : botRequestsFamily(scopedThreadKey(ref)),
    /** What the bots a thread waits for ask the person, oldest first, with what was answered. */
    botAsksAtom: (ref: ScopedThreadRef | null) =>
      ref === null ? NO_ASKS_ATOM : botAsksFamily(scopedThreadKey(ref)),
    /** The question a bot's task waits on, as the inbox has it; null for one only its task can show. */
    botQuestionAtom: (environmentId: EnvironmentId, requestId: RuntimeRequestId | null) =>
      requestId === null
        ? NO_QUESTION_ATOM
        : botQuestionFamily(JSON.stringify([environmentId, requestId])),
  };
}
