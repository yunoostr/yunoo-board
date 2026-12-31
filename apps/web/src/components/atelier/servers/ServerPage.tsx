import { Link } from "@tanstack/react-router";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { mcpServerSummary } from "@yunoo/shared/shownMcpServer";
import { T, Var } from "gt-react";
import { CheckIcon, MessageSquareIcon } from "~/icons";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { StillBotAvatar } from "../../bots/BotAvatar";
import { useMcpServerDialog } from "../../settings/McpServerDialog";
import { useMcpServerActions } from "../../settings/useMcpServerActions";
import {
  mcpServerAnswered,
  useMcpServerTry,
  useMcpServerTryText,
} from "../../settings/useMcpServerTry";
import { Button } from "../../ui/button";
import { Spinner } from "../../ui/spinner";
import { useServerAccessDialog } from "./ServerAccessDialog";
import { serverHolders } from "./serverAccess.logic";
import { ServerStateText } from "./ServerStateText";
import {
  type AtelierServer,
  type AtelierServersView,
  type ServerState,
  serverState,
} from "./useAtelierServers";

const STATE_DOT: Readonly<Record<ServerState, string>> = {
  off: "bg-muted-foreground/50",
  command: "bg-muted-foreground/50",
  checking: "bg-muted-foreground/50",
  unchecked: "bg-muted-foreground/50",
  unreachable: "bg-warning",
  "sign-in": "bg-warning",
  ready: "bg-success",
};

export function StateMark(props: { readonly state: ServerState }) {
  return (
    <span className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
      <span aria-hidden className={cn("size-1.5 rounded-full", STATE_DOT[props.state])} />
      <ServerStateText state={props.state} />
    </span>
  );
}

function HolderRow(props: {
  readonly icon: ReactNode;
  readonly name: ReactNode;
  readonly description?: ReactNode;
}) {
  return (
    <li className="flex min-h-14 items-center gap-3 border-b py-2.5">
      <span className="flex size-[30px] shrink-0 items-center justify-center">{props.icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{props.name}</span>
        {props.description === undefined ? null : (
          <span className="block truncate text-xs text-muted-foreground">{props.description}</span>
        )}
      </span>
    </li>
  );
}

export function ServerBots(props: {
  readonly environmentId: EnvironmentId;
  readonly server: AtelierServer;
  readonly bots: ReadonlyArray<Bot>;
  /** Null when this session or an administrator's policy keeps the choice as it is. */
  readonly onChoose: (() => void) | null;
}) {
  const { environmentId, server } = props;
  const holders = serverHolders(server.config.access, props.bots);
  const none =
    !holders.everyone &&
    !holders.withoutBot &&
    holders.bots.length === 0 &&
    holders.unknown.length === 0;
  const threads = <MessageSquareIcon aria-hidden className="size-4.5 text-muted-foreground" />;
  return (
    <section>
      <h2 className="mb-2 text-base font-semibold">
        <T>My bots</T>
      </h2>
      {none ? (
        <p className="border-b py-3 text-sm text-muted-foreground">
          <T>
            No bot has <Var>{server.label}</Var> yet.
          </T>
        </p>
      ) : holders.everyone ? (
        <ul>
          <HolderRow
            icon={threads}
            name={<T>All your bots and all your threads</T>}
            description={<T>Those you create later too.</T>}
          />
        </ul>
      ) : (
        <ul>
          {holders.bots.map((bot) => (
            <HolderRow
              key={bot.id}
              icon={<StillBotAvatar environmentId={environmentId} bot={bot} size={30} />}
              name={bot.name}
              description={bot.role}
            />
          ))}
          {holders.unknown.map((bot) => (
            <HolderRow
              key={bot.id}
              icon={<span className="size-[30px] rounded-full border border-dashed" />}
              name={props.bots.find((other) => other.id === bot.id)?.name ?? bot.id}
              description={<T>This bot is gone, or cannot be read</T>}
            />
          ))}
          {holders.withoutBot ? (
            <HolderRow icon={threads} name={<T>Threads without a bot</T>} />
          ) : null}
        </ul>
      )}
      {props.onChoose === null ? null : (
        <Button className="mt-4" variant={none ? "default" : "outline"} onClick={props.onChoose}>
          <T>Choose the bots</T>
        </Button>
      )}
    </section>
  );
}

/** Where the server is, how it is, and what can be done about it. */
export function ServerConnection(props: {
  readonly environmentId: EnvironmentId;
  readonly server: AtelierServer;
  readonly view: AtelierServersView;
  readonly state: ServerState;
  readonly canEdit: boolean;
  readonly onEdit: () => void;
  readonly onRemoved: () => void;
}) {
  const { environmentId, server, state, view } = props;
  const { config, label, name, status } = server;
  const trial = useMcpServerTry(environmentId);
  const tryText = useMcpServerTryText();
  const actions = useMcpServerActions({
    environmentId,
    server: name,
    name: label,
    transport: config.transport.type,
    signedIn: status?.signIn === "signed-in",
    onRemoved: props.onRemoved,
  });
  const trying = trial.state.phase === "trying";
  const needsLabs = state === "sign-in" && !view.gatewayOn;
  let note: ReactNode;
  if (trial.state.phase === "done") {
    note = mcpServerAnswered(trial.state) ? (
      <span className="flex items-start gap-2 text-muted-foreground">
        <CheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
        {tryText(trial.state.result, config.transport.type)}
      </span>
    ) : (
      <span className="text-warning-foreground">
        {tryText(trial.state.result, config.transport.type)}
      </span>
    );
  } else if (trial.state.phase === "refused") {
    note = <span className="text-destructive-foreground">{trial.state.message}</span>;
  } else if (needsLabs) {
    note = (
      <span className="text-warning-foreground">
        <T>It asks for a sign-in. Turn on the MCP gateway in Labs to sign in.</T>
      </span>
    );
  } else if (state === "sign-in") {
    note = (
      <span className="text-warning-foreground">
        <T>It asks for a sign-in: until then, no bot can use it.</T>
      </span>
    );
  } else if (state === "unreachable") {
    note = (
      <span className="text-warning-foreground">
        <T>Nothing answers at its address: until then, no bot can use it.</T>
      </span>
    );
  } else if (state === "off") {
    note = <T>It is turned off in the settings: no bot can use it.</T>;
  } else if (state === "command") {
    note = <T>Each agent starts this command when it needs it.</T>;
  } else if (state === "ready") {
    note = status?.signIn === "signed-in" ? <T>Yunoo is signed in to it.</T> : <T>It answers.</T>;
  } else if (state === "checking") {
    note = <T context="a server">Checking…</T>;
  } else {
    note = <T>Yunoo did not check whether it answers.</T>;
  }
  return (
    <section>
      <h2 className="mb-2 text-base font-semibold">
        <T>Connection</T>
      </h2>
      <div className="flex min-h-18 flex-col justify-center gap-1 border-b py-3 text-sm">
        <span className="truncate font-mono text-xs">{mcpServerSummary(config.transport)}</span>
        {/* Two lines where the longest note needs them, so that the end of a check moves nothing. */}
        <span role="status" className="min-h-[2lh] text-muted-foreground @4xl:min-h-0">
          {note}
        </span>
      </div>
      {props.canEdit ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            disabled={trying}
            aria-busy={trying}
            onClick={() => {
              void trial.run({ server: name, transport: config.transport }).then(view.refresh);
            }}
          >
            {trying ? <Spinner size="sm" /> : null}
            <T context="see whether a server answers">Try</T>
          </Button>
          <Button variant="outline" onClick={props.onEdit}>
            <T>Edit</T>
          </Button>
          <Button variant="ghost-destructive" onClick={actions.remove}>
            <T>Remove</T>
          </Button>
          {status?.signIn === "signed-in" ? (
            <Button
              variant="outline"
              disabled={actions.signingOut}
              aria-busy={actions.signingOut}
              onClick={actions.signOut}
            >
              <T>Sign out</T>
            </Button>
          ) : needsLabs ? (
            <Button
              render={
                <Link
                  to="/settings/labs"
                  search={{ machine: environmentId }}
                  hash="mcp-gateway-beta"
                />
              }
            >
              <T>Open Labs</T>
            </Button>
          ) : state === "sign-in" ? (
            <Button onClick={() => void actions.signIn()}>
              <T>Sign in</T>
            </Button>
          ) : null}
        </div>
      ) : null}
      {actions.dialogs}
    </section>
  );
}

/** What can be done with one server here, and the windows that do it. */
export function useServerDetails(
  environmentId: EnvironmentId,
  server: AtelierServer,
  view: AtelierServersView,
) {
  const { config, label, name } = server;
  const access = useServerAccessDialog(environmentId);
  const editor = useMcpServerDialog({
    environmentId,
    configs: view.configs,
    addedFor: "no-one",
  });
  const managedBy = view.managedBy(name);
  const canEdit = view.canEdit && managedBy === null;
  const state = serverState(server, view.checking);
  const chooseBots = access.choose;
  const choose =
    canEdit && chooseBots !== null ? () => chooseBots(name, label, config.access) : null;
  return { access, canEdit, choose, editor, managedBy, state };
}
