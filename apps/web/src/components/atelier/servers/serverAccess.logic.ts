import type { Bot, BotId, McpServerAccess } from "@yunoo/contracts";

export type ServerBot = McpServerAccess["bots"][number];

/** Who gets a server, as the owner reads it. */
export interface ServerHolders {
  /** Every bot and every thread, those still to come included. */
  readonly everyone: boolean;
  /** In the owner's order. */
  readonly bots: ReadonlyArray<Bot>;
  /** Given to a bot that is gone, or whose file can't be read now: kept until taken away. */
  readonly unknown: ReadonlyArray<ServerBot>;
  readonly withoutBot: boolean;
}

/**
 * The bots a choice names. One made again under the same id is another bot, and has nothing; one
 * whose settings can't be read shows a creation date that proves nothing, and stays named.
 */
export function serverHolders(
  access: McpServerAccess | undefined,
  bots: ReadonlyArray<Bot>,
): ServerHolders {
  if (access === undefined) return { everyone: true, bots, unknown: [], withoutBot: true };
  const since = new Map<BotId, string>(access.bots.map((bot) => [bot.id, bot.since]));
  const byId = new Map(bots.map((bot) => [bot.id, bot]));
  return {
    everyone: false,
    bots: bots.filter(
      (bot) => bot.settingsNotice === undefined && since.get(bot.id) === bot.createdAt,
    ),
    unknown: access.bots.filter(({ id }) => {
      const bot = byId.get(id);
      return bot === undefined || bot.settingsNotice !== undefined;
    }),
    withoutBot: access.withoutBot,
  };
}

/** A choice being made. */
export interface AccessDraft {
  readonly everyone: boolean;
  readonly chosen: ReadonlyArray<ServerBot>;
  readonly withoutBot: boolean;
}

/**
 * What the window opens on: the saved choice, or everyone. Leaving "everyone" starts from what
 * everyone has today, so nobody loses the server before the owner unchecks them.
 */
export function accessDraft(
  access: McpServerAccess | undefined,
  bots: ReadonlyArray<Bot>,
): AccessDraft {
  const holders = serverHolders(access, bots);
  return {
    everyone: holders.everyone,
    chosen: [
      ...holders.bots
        .filter((bot) => bot.settingsNotice === undefined)
        .map((bot) => ({ id: bot.id, since: bot.createdAt })),
      ...holders.unknown,
    ],
    withoutBot: holders.withoutBot,
  };
}

export const accessOf = (draft: AccessDraft): McpServerAccess | null =>
  draft.everyone ? null : { bots: draft.chosen, withoutBot: draft.withoutBot };
