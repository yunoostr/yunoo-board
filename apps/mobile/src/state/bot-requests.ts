import { useAtomValue } from "@effect/atom-react";
import { createBotRequestAtoms } from "@yunoo/client-runtime/state/botRequestAtoms";
import type {
  BotMessage,
  EnvironmentId,
  RuntimeRequestId,
  ScopedThreadRef,
} from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { botMailEnvironment } from "./bot-mail";
import { botEnvironment } from "./bots";
import { inboxEnvironment } from "./inbox";
import { environmentShell } from "./shell";
import { environmentThreadShells } from "./threads";

const mailAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.map(botMailEnvironment.list({ environmentId, input: {} }), (result) =>
    AsyncResult.getOrElse(result, () => null),
  ).pipe(Atom.withLabel(`mobile-bot-mail:${environmentId}`)),
);

const { threadBotMailAtom, botRequestsAtom, botQuestionAtom } = createBotRequestAtoms({
  label: "mobile",
  mailAtom,
  botsAtom: Atom.family((environmentId: EnvironmentId) =>
    Atom.map(botEnvironment.list({ environmentId, input: {} }), (result) =>
      AsyncResult.getOrElse(result, () => null),
    ),
  ),
  inboxAtom: Atom.family((environmentId: EnvironmentId) =>
    Atom.map(inboxEnvironment.list({ environmentId, input: {} }), (result) =>
      AsyncResult.getOrElse(result, () => null),
    ),
  ),
  shellStatusAtom: environmentShell.statusAtom,
  threadShellAtom: environmentThreadShells.quietThreadShellAtom,
});

/** Whether the server's mail came: neither while it loads, nor when it never did. */
export const useBotMailArrived = (threadRef: ScopedThreadRef) =>
  useAtomValue(mailAtom(threadRef.environmentId), (messages) => messages !== null);

const NO_MAIL: ReadonlyArray<BotMessage> = [];

/** The mail between the bots of an environment; empty until it comes. */
export const useBotMail = (environmentId: EnvironmentId): ReadonlyArray<BotMessage> =>
  useAtomValue(mailAtom(environmentId)) ?? NO_MAIL;

/** How the mail a thread sent and received reads in its conversation; null until the mail came. */
export const useThreadBotMail = (threadRef: ScopedThreadRef | null) =>
  useAtomValue(threadBotMailAtom(threadRef));

/** What a thread asked other bots, with what each open request's task is doing now. */
export const useBotRequests = (threadRef: ScopedThreadRef) =>
  useAtomValue(botRequestsAtom(threadRef));

/** The question a bot's task waits on, as the inbox has it; null for one only its task can show. */
export const useBotQuestion = (environmentId: EnvironmentId, requestId: RuntimeRequestId | null) =>
  useAtomValue(botQuestionAtom(environmentId, requestId));
