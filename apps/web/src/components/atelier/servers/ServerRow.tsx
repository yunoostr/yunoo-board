import { useNavigate } from "@tanstack/react-router";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { T } from "gt-react";
import { use } from "react";

import { BotStack } from "../../catalog/BotStack";
import { CatalogRow } from "../../catalog/Catalog";
import { ShelfTile, ShelvesContext } from "../../new-design/atelier/Shelf";
import { serverIsLost } from "./atelierServers.logic";
import { serverHolders } from "./serverAccess.logic";
import { ServerIcon } from "./ServerIcon";
import { ServerStateText } from "./ServerStateText";
import { type AtelierServer, serverState } from "./useAtelierServers";

/** A server added by hand, among the apps. */
export function ServerRow(props: {
  readonly environmentId: EnvironmentId;
  readonly server: AtelierServer;
  readonly bots: ReadonlyMap<string, Bot>;
}) {
  const navigate = useNavigate();
  const { environmentId, server } = props;
  const holders = serverHolders(server.config.access, [...props.bots.values()]);
  const state = serverState(server, false);
  const onShelf = use(ShelvesContext);
  const icon = <ServerIcon icon={server.status?.icon} />;
  return (
    <CatalogRow
      icon={onShelf ? <ShelfTile>{icon}</ShelfTile> : icon}
      name={server.label}
      // Whether it answers is known after the rest: it takes the place of this line, and moves none.
      description={
        serverIsLost(server) ? (
          <span className="text-warning-foreground">
            <ServerStateText state={state} />
          </span>
        ) : state === "off" ? (
          <ServerStateText state={state} />
        ) : (
          <T context="a server">Added by hand</T>
        )
      }
      trailing={
        holders.everyone ? (
          <span className="shrink-0 text-sm text-muted-foreground">
            <T>All bots</T>
          </span>
        ) : (
          <BotStack environmentId={environmentId} bots={holders.bots} />
        )
      }
      onOpen={() =>
        void navigate({
          to: "/atelier/servers/$name",
          params: { name: server.name },
          search: { env: environmentId },
        })
      }
    />
  );
}
