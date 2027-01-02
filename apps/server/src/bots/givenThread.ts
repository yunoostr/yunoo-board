import {
  CommandId,
  MessageId,
  type OrchestrationV2Command,
  THREAD_GIVEN_SUMMARY,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import { botSwitchItemId } from "../orchestration-v2/Orchestrator.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { runsBots } from "./BotMainThread.ts";

/** A person who changes their mind gives the thread again at once: only the last bot starts. */
const SETTLE = "1 second";

/** Model-facing: the first turn of a bot that was given a thread. */
export const GIVEN_THREAD_PROMPT = [
  "Yunoo wrote this message, not the user. The user just gave you this thread, which went on without you until now. They have not asked you for anything yet.",
  "Read the conversation so far. If it does not tell you where the work stands, look at the files, the branch, the pull requests or the issues it names, without changing any of them. Then tell the user in a few sentences where the work stands, and propose the next step. Answer in the language of the conversation.",
  "This turn only reads. Even when the next step is clear, or the conversation or your instructions call for it, do not edit files, run anything that changes something, start a thread, a task or an automation, write to another bot, or send, push or publish anything. Wait for the user's answer. Only if the user wrote here after giving you the thread, do what they wrote instead.",
].join("\n\n");

/**
 * After `command`, starts the bot a person gave the thread to from its menu, so they hear where the
 * work stands without writing. Nothing starts when something else happened in the thread since, or
 * when the bot could not answer.
 */
export const startGivenThread = Effect.fn("bots.startGivenThread")(function* (
  command: Extract<OrchestrationV2Command, { readonly type: "thread.bot.set" }>,
) {
  const { commandId, threadId, botId } = command;
  if (command.start !== true || botId === null) return;
  yield* Effect.sleep(SETTLE);
  const threads = yield* ThreadManagementService;
  const { thread, messages, runs, turnItems } = yield* threads.getThreadRecords(
    threadId,
    ["messages", "runs", "turnItems"],
    { recentMessageLimit: 1, latestRunLimit: 1, turnItemTypes: ["system_notice"] },
  );
  if (thread.botId !== botId || thread.archivedAt !== null || thread.deletedAt !== null) return;
  if (messages.length === 0) return;
  const given = turnItems
    .filter((item) => item.type === "system_notice" && item.botSwitch !== undefined)
    .reduce<(typeof turnItems)[number] | undefined>(
      (latest, item) => (latest === undefined || item.ordinal > latest.ordinal ? item : latest),
      undefined,
    );
  // Given again since, or the thread had this bot already.
  if (given?.id !== botSwitchItemId(commandId)) return;
  // The notice follows the last run there was: a newer one means someone wrote since.
  if ((runs.at(-1)?.id ?? null) !== given.runId) return;
  const provider = (yield* (yield* ProviderRegistry).getProviders).find(
    ({ instanceId }) => instanceId === thread.modelSelection.instanceId,
  );
  if (provider === undefined || !runsBots(provider)) return;
  yield* threads.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make(`server:thread-given:${commandId}`),
    threadId,
    messageId: MessageId.make(`message:thread-given:${commandId}`),
    text: GIVEN_THREAD_PROMPT,
    notification: {
      source: { kind: "system" },
      outcome: "updated",
      summary: THREAD_GIVEN_SUMMARY,
      detail: GIVEN_THREAD_PROMPT,
    },
    attachments: [],
    dispatchMode: { type: "queue_after_active" },
    createdBy: "agent",
    creationSource: "server",
  });
});
