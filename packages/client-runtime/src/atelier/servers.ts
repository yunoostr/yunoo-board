import type {
  Bot,
  BotId,
  McpGatewayServer,
  McpServerAccess,
  McpServerConfig,
} from "@yunoo/contracts";

import { folded } from "./apps.ts";

/** The name a server shows: its own, or the one agents know it by. */
export const mcpServerLabel = (name: string, config: McpServerConfig | undefined) =>
  config?.label ?? name;

export interface AtelierServer {
  /** The key it is saved under, by which agents know it. */
  readonly name: string;
  /** The name it shows. */
  readonly label: string;
  readonly config: McpServerConfig;
  /** What the environment found on asking it; undefined until it has, and when it could not. */
  readonly status: McpGatewayServer | undefined;
}

export type ServerState =
  | "off"
  /** Agents start its command themselves: only a try tells whether it answers. */
  | "command"
  | "checking"
  | "unchecked"
  | "unreachable"
  | "sign-in"
  | "ready";

/** How a server is, for one that is slow or gone to say so without holding the others back. */
export function serverState(server: AtelierServer, checking: boolean): ServerState {
  if (!server.config.enabled) return "off";
  if (server.config.transport.type === "stdio") return "command";
  if (server.status === undefined) return checking ? "checking" : "unchecked";
  if (server.status.unavailable === "insecure-address") return "unchecked";
  if (server.status.signIn === "unreachable" || server.status.silent === true) return "unreachable";
  return server.status.signIn === "signed-out" ? "sign-in" : "ready";
}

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

/** The servers whose name, or the one agents know them by, holds every word. */
export function searchServers(
  servers: ReadonlyArray<AtelierServer>,
  search: string,
): ReadonlyArray<AtelierServer> {
  const words = folded(search).split(/\s+/);
  return servers.filter((server) => {
    const text = folded(`${server.label} ${server.name}`);
    return words.every((word) => text.includes(word));
  });
}

/** Whether the server can't be used until something is done about it. */
export const serverIsLost = (server: AtelierServer) =>
  ["unreachable", "sign-in"].includes(serverState(server, false));

export const serverUsedBy = (server: AtelierServer, bot: Bot) => {
  const holders = serverHolders(server.config.access, [bot]);
  return holders.everyone || holders.bots.length > 0;
};

/** The same filter as for apps: both or neither of `given` and `unused` keep every server. */
export const filterServers = (
  servers: ReadonlyArray<AtelierServer>,
  bots: ReadonlyMap<BotId, Bot>,
  filter: { readonly given: boolean; readonly unused: boolean; readonly reconnect: boolean },
) => {
  const team = [...bots.values()];
  return servers.filter((server) => {
    const holders = serverHolders(server.config.access, team);
    return (
      (!filter.reconnect || serverIsLost(server)) &&
      (filter.given === filter.unused ||
        filter.given === (holders.everyone || holders.bots.length > 0))
    );
  });
};
