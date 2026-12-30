import type { StaticScreenProps } from "@react-navigation/native";
import {
  type AccessDraft,
  accessDraft,
  accessOf,
  type AtelierServer,
  serverHolders,
  serverState,
} from "@yunoo/client-runtime/atelier/servers";
import { type Bot, EnvironmentId, type McpServerAccess } from "@yunoo/contracts";
import { mcpServerSummary } from "@yunoo/shared/shownMcpServer";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ND } from "../metrics";
import { NdRow, NdSectionTitle } from "../NdRow";
import { RowFormSurface } from "../rows/RowFormSurface";
import { AtelierFrame } from "./AtelierFrame";
import { ServerTile } from "./AtelierMarks";
import { BotAccessRow, Note, PageSubject, SmallButton } from "./AtelierParts";
import { Verbatim } from "./GithubReview";
import {
  useServerAccessProblem,
  useServerNote,
  useServerStateText,
  useServerTryText,
} from "./serverTexts";
import { useAtelierServers, useMachineBots } from "./useAtelier";

/** Who gets a server, and changing it. Refused when it is no longer what the person sees. */
function useAccess(environmentId: EnvironmentId, server: AtelierServer) {
  const problemOf = useServerAccessProblem();
  const setAccess = useAtomCommand(serverEnvironment.setMcpServerAccess, { reportFailure: false });
  const saved = server.config.access;
  // What was just saved, until the machine's settings say it themselves.
  const [answer, setAnswer] = useState<{
    readonly to: McpServerAccess | undefined;
    readonly access: McpServerAccess | undefined;
  } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const access = answer !== null && answer.to === saved ? answer.access : saved;
  const save = async (draft: AccessDraft) => {
    setIsSaving(true);
    setProblem(null);
    const next = accessOf(draft);
    const result = await setAccess({
      environmentId,
      input: { server: server.name, access: next, seen: access ?? null },
    });
    setIsSaving(false);
    if (result._tag === "Success") setAnswer({ to: saved, access: next ?? undefined });
    else setProblem(problemOf(result));
  };
  return { access, isSaving, problem, save: (draft: AccessDraft) => void save(draft) };
}

function ServerBots(props: {
  readonly environmentId: EnvironmentId;
  readonly server: AtelierServer;
  readonly bots: ReadonlyArray<Bot>;
  readonly canEdit: boolean;
}) {
  const gt = useGT();
  const { bots, environmentId, server } = props;
  const { access, isSaving, problem, save } = useAccess(environmentId, server);
  const disabled = isSaving || !props.canEdit;
  const draft = accessDraft(access, bots);
  const holders = serverHolders(access, bots);
  const gone = holders.unknown.filter(({ id }) => !bots.some((bot) => bot.id === id));
  const choose = (held: AccessDraft["chosen"][number], on: boolean) =>
    save({
      ...draft,
      chosen: [...draft.chosen.filter(({ id }) => id !== held.id), ...(on ? [held] : [])],
    });
  return (
    <>
      <NdSectionTitle>{gt`Who can use it`}</NdSectionTitle>
      <Note>{gt`A bot you leave out does not see this server and cannot use it.`}</Note>
      <NdRow
        title={gt`All your bots and all your threads`}
        subtitle={gt`Those you create later too.`}
        trailing={
          <ThemedSwitch
            accessibilityLabel={gt`All your bots and all your threads`}
            value={draft.everyone}
            disabled={disabled}
            // Turned off, it stays with every bot of today, for the person to take it off some.
            onValueChange={(everyone) => save({ ...draft, everyone })}
          />
        }
      />
      {draft.everyone ? null : (
        <>
          {bots.map((bot) => {
            const held = draft.chosen.find(({ id }) => id === bot.id);
            const isUnreadable = bot.settingsNotice !== undefined;
            return (
              <BotAccessRow
                key={bot.id}
                environmentId={environmentId}
                bot={bot}
                has={held !== undefined}
                {...(isUnreadable
                  ? { note: gt`Its file cannot be read: no access until it is repaired` }
                  : {})}
                // It can keep what it was given or lose it, not be given more.
                disabled={disabled || (isUnreadable && held === undefined)}
                onChange={(on) => choose(held ?? { id: bot.id, since: bot.createdAt }, on)}
              />
            );
          })}
          {gone.map((bot) => (
            <NdRow
              key={bot.id}
              leading={
                <View
                  className="rounded-full border border-dashed border-nd-faint"
                  style={{ width: ND.rowFace, height: ND.rowFace }}
                />
              }
              title={bot.id}
              subtitle={gt`This bot is gone, or cannot be read`}
              trailing={
                <ThemedSwitch
                  accessibilityLabel={bot.id}
                  value
                  disabled={disabled}
                  onValueChange={() => choose(bot, false)}
                />
              }
            />
          ))}
          <NdRow
            title={gt`Threads without a bot`}
            trailing={
              <ThemedSwitch
                accessibilityLabel={gt`Threads without a bot`}
                value={draft.withoutBot}
                disabled={disabled}
                onValueChange={(withoutBot) => save({ ...draft, withoutBot })}
              />
            }
          />
        </>
      )}
      {problem === null ? null : <Note tone="error">{problem}</Note>}
    </>
  );
}

type Trial =
  | { readonly phase: "idle" | "trying" }
  | { readonly phase: "done"; readonly text: string; readonly answered: boolean }
  | { readonly phase: "refused"; readonly text: string };

/** Where the server is, and asking it whether it answers. */
function ServerConnection(props: {
  readonly environmentId: EnvironmentId;
  readonly server: AtelierServer;
  readonly note: string;
  readonly isLost: boolean;
  readonly canTry: boolean;
  readonly onTried: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const tryText = useServerTryText();
  const { environmentId, server } = props;
  const { transport } = server.config;
  const send = useAtomCommand(serverEnvironment.tryMcpServer, { reportFailure: false });
  const [trial, setTrial] = useState<Trial>({ phase: "idle" });
  const running = useRef<AbortController | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a closed page must stop the command its try started
  useEffect(
    () => () => {
      running.current?.abort();
      running.current = null;
    },
    [],
  );
  const run = async () => {
    const controller = new AbortController();
    running.current = controller;
    setTrial({ phase: "trying" });
    const result = await send(
      { environmentId, input: { server: server.name, transport } },
      { signal: controller.signal },
    );
    if (running.current !== controller) return;
    running.current = null;
    setTrial(
      result._tag === "Success"
        ? {
            phase: "done",
            text: tryText(result.value, transport.type),
            answered: result.value.outcome !== "failed",
          }
        : { phase: "refused", text: formatEnvironmentQueryError(result.cause, m) },
    );
    props.onTried();
  };
  const isTold = trial.phase === "done" || trial.phase === "refused";
  const tone =
    trial.phase === "refused"
      ? "error"
      : (trial.phase === "done" ? !trial.answered : props.isLost)
        ? "warning"
        : "plain";
  return (
    <>
      <NdSectionTitle>{gt`Connection`}</NdSectionTitle>
      <Verbatim>{mcpServerSummary(transport)}</Verbatim>
      <Note
        tone={tone}
        action={
          props.canTry ? (
            <SmallButton
              label={gt({ context: "see whether a server answers" })`Try`}
              loading={trial.phase === "trying"}
              onPress={() => void run()}
            />
          ) : undefined
        }
      >
        {isTold ? trial.text : props.note}
      </Note>
      <Note>{gt`Change its address, sign in to it or remove it from a computer.`}</Note>
    </>
  );
}

function ServerBody(props: {
  readonly environmentId: EnvironmentId;
  readonly server: AtelierServer;
  readonly view: ReturnType<typeof useAtelierServers>;
  readonly bots: ReadonlyArray<Bot>;
}) {
  const gt = useGT();
  const stateText = useServerStateText();
  const noteOf = useServerNote();
  const { bots, environmentId, server, view } = props;
  const { config, label, name } = server;
  const managedBy = view.managedBy(name);
  const canEdit = view.canEdit && managedBy === null;
  const state = serverState(server, view.checking);
  return (
    <AtelierFrame title={label}>
      <PageSubject
        mark={<ServerTile server={server} size={ND.emptyFace} />}
        name={label}
        description={gt({ context: "a server" })`Added by hand`}
        state={stateText(state)}
      />
      {managedBy === null ? null : <Note>{gt`Managed by ${{ organization: managedBy }}.`}</Note>}
      <ServerBots environmentId={environmentId} server={server} bots={bots} canEdit={canEdit} />
      <ServerConnection
        // A server saved with another address starts its tries over.
        key={mcpServerSummary(config.transport)}
        environmentId={environmentId}
        server={server}
        note={noteOf(state, server.status?.signIn === "signed-in")}
        isLost={state === "unreachable" || state === "sign-in"}
        canTry={canEdit}
        onTried={view.refresh}
      />
      <NdSectionTitle>{gt`More info`}</NdSectionTitle>
      <NdRow
        title={gt`Where the data goes`}
        subtitle={
          config.transport.type === "http"
            ? gt`Straight to its address.`
            : gt`To a command on the computer.`
        }
      />
      <NdRow title={gt`Its name for your bots`} subtitle={name} />
    </AtelierFrame>
  );
}

export type AtelierServerParams = {
  readonly environmentId: EnvironmentId;
  readonly name: string;
};

function OpenedServer(props: AtelierServerParams) {
  const gt = useGT();
  const { environmentId, name } = props;
  const view = useAtelierServers(environmentId);
  const { bots, error, loaded } = useMachineBots(environmentId);
  const server = view.servers.find((each) => each.name === name);
  // A choice made without the bots would leave them out.
  if (server !== undefined && loaded) {
    return <ServerBody environmentId={environmentId} server={server} view={view} bots={bots} />;
  }
  return (
    <AtelierFrame title={server?.label ?? name}>
      <Note>
        {view.loaded && !view.known
          ? gt`Yunoo is too old on this computer to show its servers here. They are in its settings.`
          : view.loaded && server === undefined
            ? gt`No server is named ${{ name }} here.`
            : (error ?? gt`Reading your servers…`)}
      </Note>
    </AtelierFrame>
  );
}

/** One server added by hand: who has it, and whether it answers. */
export function ServerPage({ route }: StaticScreenProps<AtelierServerParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const { name } = route.params;
  return (
    <RowFormSurface>
      <View className="flex-1 bg-nd-canvas">
        <OpenedServer key={`${environmentId} ${name}`} environmentId={environmentId} name={name} />
      </View>
    </RowFormSurface>
  );
}
