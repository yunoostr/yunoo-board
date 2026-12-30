import type { OrchestrationV2ThreadShell, SpaceId } from "@yunoo/contracts";

/**
 * The space of what an agent opens from a thread without a bot: the thread's own. A bot's thread
 * gives none, even one it kept from before that bot: what it opens follows the bot.
 */
export const openerSpace = (
  thread: Pick<OrchestrationV2ThreadShell, "botId" | "spaceId"> | undefined,
): { readonly spaceId?: SpaceId } =>
  thread === undefined || thread.botId !== undefined || thread.spaceId === undefined
    ? {}
    : { spaceId: thread.spaceId };
