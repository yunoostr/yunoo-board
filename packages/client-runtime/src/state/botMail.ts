import { type BotMailEvent, type BotMessage, type ThreadId, WS_METHODS } from "@yunoo/contracts";
import * as Stream from "effect/Stream";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

const oldestFirst = (left: BotMessage, right: BotMessage) =>
  left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);

/** Messages stay oldest first, whichever event arrives. */
export function applyBotMailEvent(
  messages: ReadonlyArray<BotMessage>,
  event: BotMailEvent,
): ReadonlyArray<BotMessage> {
  switch (event.type) {
    case "snapshot":
      return [...event.messages].sort(oldestFirst);
    case "upserted":
      return [...messages.filter((message) => message.id !== event.message.id), event.message].sort(
        oldestFirst,
      );
  }
}

/** What a thread sent and delivered that nobody has answered yet: a question or handoff with no reply. */
export function unansweredMessagesFrom(
  messages: ReadonlyArray<BotMessage>,
  threadId: ThreadId,
): ReadonlyArray<BotMessage> {
  const answered = new Set(
    messages.flatMap((message) => (message.status === "dropped" ? [] : (message.inReplyTo ?? []))),
  );
  return messages.filter(
    (message) =>
      message.fromThreadId === threadId &&
      message.type !== "reply" &&
      message.status !== "held" &&
      message.status !== "dropped" &&
      !answered.has(message.id),
  );
}

export function createBotMailEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** Every message of the environment, kept current by `botMail.subscribe`. */
    list: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:bot-mail:list",
      tag: WS_METHODS.botMailSubscribe,
      transform: (events) =>
        events.pipe(
          Stream.scan((): ReadonlyArray<BotMessage> => [], applyBotMailEvent),
          // The server sends every message first; the empty seed is not a state of its own.
          Stream.drop(1),
        ),
    }),
    /** Relaunches a bot that went quiet, or goes on without its answer. */
    handleSilentTask: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-mail:handle-silent-task",
      tag: WS_METHODS.botsHandleSilentTask,
    }),
    /** Answers a question between two bots in place of the one that was asked. */
    answerInPlace: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-mail:answer-in-place",
      tag: WS_METHODS.botsAnswerInPlace,
    }),
  };
}
