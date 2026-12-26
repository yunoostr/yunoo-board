import { BotId, type OrchestrationV2ThreadShell, type ThreadId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as BotMail from "./BotMail.ts";

// More threads than any chain of bots asking bots; past it, the origin counts as lost.
const MAX_CHAIN = 64;

/**
 * Who asked a thread to act: the bot that opened it (`originBot`), the bots of the threads that
 * opened it (`spawnedBy`), and the bots of the threads that wrote to it since a person last did,
 * each with its own chain. `copies` also goes from a fork or a delegated task to its parent.
 */
export const threadChain = Effect.fn("bots.threadChain")(function* (
  own: OrchestrationV2ThreadShell,
  { copies = false }: { readonly copies?: boolean } = {},
) {
  const service = yield* ThreadManagementService.ThreadManagementService;
  const mail = yield* BotMail.BotMail;
  const askers = new Set<BotId>();
  const threads = [own];
  const seen = new Set<ThreadId>([own.id]);
  let lost = false;
  let isSenderGone = false;
  for (const current of threads) {
    if (current.originBot !== undefined) askers.add(current.originBot.botId);
    const senders = yield* mail.sendersInto(current.id);
    for (const { botId } of senders) if (botId !== null) askers.add(BotId.make(botId));
    const copiedFrom = copies ? current.lineage.parentThreadId : null;
    const parents: Array<{ readonly id: ThreadId; readonly required: boolean }> = [
      ...(current.spawnedBy === undefined
        ? []
        : [{ id: current.spawnedBy.threadId, required: true }]),
      ...(copiedFrom === null ? [] : [{ id: copiedFrom, required: true }]),
      // A mail's thread may be gone, its bot still counts; any other sender must be found.
      ...senders.map((sender) => ({ id: sender.threadId, required: sender.botId === null })),
    ];
    for (const parent of parents) {
      if (seen.has(parent.id)) continue;
      seen.add(parent.id);
      if (seen.size > MAX_CHAIN) {
        lost = true;
        break;
      }
      const found = yield* service.getThreadShell(parent.id);
      if (found === null) {
        if (parent.required) lost = true;
        else isSenderGone = true;
        continue;
      }
      if (found.botId !== undefined) askers.add(found.botId);
      threads.push(found);
    }
    if (lost) break;
  }
  return {
    /** Every bot up the chain, the thread's own aside unless it is up there too. */
    askers,
    /** The thread itself, then those up the chain that were found. */
    threads,
    /** Some thread up the chain cannot be found: its origin is unknown. */
    lost,
    /** The thread of a bot's mail is gone: its bot is known, not what started it. */
    isSenderGone,
  };
});
