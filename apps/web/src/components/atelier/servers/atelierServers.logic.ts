import type { Bot, BotId } from "@yunoo/contracts";

import { folded } from "../apps/atelierApps.logic";
import { serverHolders } from "./serverAccess.logic";
import { type AtelierServer, serverState } from "./useAtelierServers";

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
