import { useNavigate } from "@tanstack/react-router";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { mcpServerSummary } from "@yunoo/shared/shownMcpServer";
import { T, useGT, Var } from "gt-react";

import { ServerIcon } from "../../atelier/servers/ServerIcon";
import {
  ServerBots,
  ServerConnection,
  StateMark,
  useServerDetails,
} from "../../atelier/servers/ServerPage";
import {
  type AtelierServer,
  type AtelierServersView,
  useAtelierServers,
} from "../../atelier/servers/useAtelierServers";
import { useAtelierPage } from "../../atelier/useAtelierPage";
import { ManagedNotice } from "../../ManagedPolicy";
import { AtelierFrame, AtelierNote, BackToAtelier } from "./AtelierFrame";
import { DetailColumns, DetailHeader, DetailSection, InfoRow, RowFrame } from "./DetailParts";
import { ShelfTile } from "./Shelf";

function ServerBody(props: {
  readonly environmentId: EnvironmentId;
  readonly server: AtelierServer;
  readonly view: AtelierServersView;
  readonly bots: ReadonlyArray<Bot>;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, server, view } = props;
  const { config, label, name } = server;
  const { access, canEdit, choose, editor, managedBy, state } = useServerDetails(
    environmentId,
    server,
    view,
  );
  return (
    <>
      <DetailHeader
        tile={
          <ShelfTile large>
            <ServerIcon icon={server.status?.icon} />
          </ShelfTile>
        }
        name={label}
        description={gt({ context: "a server" })`Added by hand`}
        action={<StateMark state={state} />}
      />
      <DetailColumns
        main={
          <>
            {managedBy === null ? null : (
              <ManagedNotice>
                <T>
                  Managed by <Var>{managedBy}</Var>.
                </T>
              </ManagedNotice>
            )}
            <ServerBots
              environmentId={environmentId}
              server={server}
              bots={props.bots}
              onChoose={choose}
            />
            <ServerConnection
              // A server saved with another address starts its tries over.
              key={mcpServerSummary(config.transport)}
              environmentId={environmentId}
              server={server}
              view={view}
              state={state}
              canEdit={canEdit}
              onEdit={() => editor.edit(name, config)}
              onRemoved={() =>
                void navigate({ to: "/atelier", search: { env: environmentId, tab: "apps" } })
              }
            />
          </>
        }
        aside={
          <DetailSection title={<T>Info</T>}>
            <RowFrame>
              <InfoRow label={<T>Where the data goes</T>}>
                {config.transport.type === "http" ? (
                  <T>Straight to its address.</T>
                ) : (
                  <T>To a command on the computer.</T>
                )}
              </InfoRow>
              <InfoRow label={<T>Its name for your bots</T>}>
                <span className="font-mono">{name}</span>
              </InfoRow>
            </RowFrame>
          </DetailSection>
        }
      />
      {access.dialog}
      {editor.dialog}
    </>
  );
}

/** One server added by hand, in the new design's Atelier. */
export function NewServerPage(props: { readonly name: string; readonly env: string | undefined }) {
  const navigate = useNavigate();
  const page = useAtelierPage({ env: props.env }, false);
  const { bots, botsLoaded, environmentId } = page;
  const view = useAtelierServers(environmentId);
  const server = view.servers.find((each) => each.name === props.name);
  return (
    <AtelierFrame
      page={page}
      onEnvironment={(env) =>
        void navigate({
          to: "/atelier/servers/$name",
          params: { name: props.name },
          search: { env },
          replace: true,
        })
      }
    >
      <BackToAtelier search={environmentId === null ? {} : { env: environmentId }} />
      {environmentId === null ? (
        <AtelierNote>
          <T>No computer is connected.</T>
        </AtelierNote>
      ) : server !== undefined && botsLoaded && view.loaded ? (
        <ServerBody
          key={`${environmentId} ${server.name}`}
          {...{ environmentId, server, view, bots }}
        />
      ) : view.loaded && !view.known ? (
        <AtelierNote>
          <T>
            Yunoo is too old on this computer to show its servers here. They are in its settings.
          </T>
        </AtelierNote>
      ) : !view.loaded || server !== undefined ? (
        <AtelierNote>
          <T>Reading your servers…</T>
        </AtelierNote>
      ) : (
        <AtelierNote>
          <T>
            No server is named <Var>{props.name}</Var> here.
          </T>
        </AtelierNote>
      )}
    </AtelierFrame>
  );
}
