import {
  type BotsConnection,
  botsConnections,
  isMissing,
} from "@yunoo/client-runtime/state/botProtection";
import {
  AuthProvidersManageScope,
  type BotProtectionState,
  type EnvironmentId,
} from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { part, plural, T, useGT, useLocale, Var } from "gt-react";
import { ArrowRightIcon, ArrowUpRightIcon, CopyIcon, ShieldIcon } from "lucide-react";
import { type ReactNode, type RefObject, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { useBotProtection } from "~/state/botProtection";
import { useBotsOf } from "~/state/bots";
import type { EnvironmentPresentation } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { useAppsCut, useKeepsAppHistory } from "../atelier/apps/useAppsCut";
import { useSettingsScope } from "../settings/SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { useSearchableSetting } from "../settings/settingsSearch";
import { usesApps } from "../settings/useAvailableSettingsSearchItems";
import { Button, InlineButton } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { DisconnectGitHubDialog } from "./DisconnectGitHubDialog";
import { GitHubKeysLeft } from "./GitHubKeysLeft";
import { LimitsDialog } from "./LimitsDialog";
import { ProtectDialog, useDistantComputer } from "./ProtectDialog";
import { isProtected, isTurnedOff } from "./protection.logic";
import { ConnectionIcon, ConnectName, CopyButton, useBotNames } from "./Step";
import { startedMeanwhile, TurnOffDialog } from "./TurnOffDialog";

/** The state of the bots' protection on one computer, their connections, and both ways to change it. */
export function ProtectionSettingsPanel() {
  const { environment } = useSettingsScope();
  return (
    <SettingsPageContainer>
      {environment?.connection.phase !== "connected" ? (
        <Unavailable>
          <T>Connect an environment to see how its apps are protected.</T>
        </Unavailable>
      ) : (
        <Environment key={environment.environmentId} environment={environment} />
      )}
    </SettingsPageContainer>
  );
}

function Header(props: { readonly children: ReactNode }) {
  return (
    <header className="flex items-center gap-4 px-3 sm:px-4">
      <span
        aria-hidden
        className="flex size-12 shrink-0 items-center justify-center rounded-2xl border bg-card"
      >
        <ShieldIcon className="size-5" />
      </span>
      <div className="min-w-0 space-y-0.5">
        <h1 className="text-xl font-semibold">
          <T>App protection</T>
        </h1>
        {/* Three lines on a phone, whatever it says, so that nothing under it moves. */}
        <p className="text-sm text-muted-foreground max-sm:min-h-15">{props.children}</p>
      </div>
    </header>
  );
}

const About = () => <T>A hidden account for your bots, which can’t open your apps or Yunoo.</T>;

/** Why this page can't say more, in the place of the state. */
function Unavailable(props: { readonly children: ReactNode }) {
  const setting = useSearchableSetting();
  const gt = useGT();
  return (
    <>
      <Header>
        <About />
      </Header>
      <SettingsSection {...setting("app-protection")} title={gt`State`}>
        <div className="px-4 py-3 text-sm text-muted-foreground">{props.children}</div>
      </SettingsSection>
    </>
  );
}

function Environment(props: { readonly environment: EnvironmentPresentation }) {
  const { environment } = props;
  const { environmentId, label } = environment;
  const shown = usesApps(environment);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const knows = environment.serverConfig?.environment.capabilities.botProtection === true;
  const { state, error, refresh } = useBotProtection(shown ? environmentId : null);
  const { bots, loaded } = useBotsOf(shown ? environmentId : null);
  if (!shown) {
    return (
      <Unavailable>
        <T>
          Apps are turned off on <Var>{label}</Var>. Turn them on in{" "}
          <Link to="/settings/labs" className="underline underline-offset-2">
            Labs
          </Link>
          .
        </T>
      </Unavailable>
    );
  }
  if (!knows) {
    return (
      <Unavailable>
        <T>
          Yunoo on <Var>{label}</Var> is too old to protect your apps from here. Update it first.
        </T>
      </Unavailable>
    );
  }
  if (!canManage) {
    return (
      <Unavailable>
        <T>
          This connection lacks permission to see how apps are protected on <Var>{label}</Var>.
        </T>
      </Unavailable>
    );
  }
  if (state === null && error !== null) {
    return (
      <Unavailable>
        <div className="flex flex-wrap items-center gap-3">
          <T>The state of the protection could not be read.</T>
          <Button size="sm" variant="outline" onClick={refresh}>
            <T>Try again</T>
          </Button>
        </div>
      </Unavailable>
    );
  }
  // Shown at once and whole: what comes after the state would push the rest.
  if (state === null || !loaded) {
    return (
      <Unavailable>
        <T>Reading the state of the protection…</T>
      </Unavailable>
    );
  }
  return (
    <Protection
      environmentId={environmentId}
      state={state}
      fullAccess={bots.filter((bot) => bot.permissions === "full-access").map(({ name }) => name)}
    />
  );
}

type Opened =
  | { readonly id: "protect"; readonly connect?: BotsConnection["id"] }
  | { readonly id: "off"; readonly seenFailure: string | null }
  | { readonly id: "gitHub" }
  | { readonly id: "limits" };

function Protection(props: {
  readonly environmentId: EnvironmentId;
  readonly state: BotProtectionState;
  /** The names of the bots that go beyond what they are given while protection is off. */
  readonly fullAccess: ReadonlyArray<string>;
}) {
  const { environmentId, state } = props;
  const setting = useSearchableSetting();
  const gt = useGT();
  const computer = useDistantComputer(environmentId);
  const [opened, setOpened] = useState<Opened | null>(null);
  /** The buttons change with the state: focus goes back to the one that is there. */
  const stateButton = useRef<HTMLButtonElement>(null);
  const stateTitle = useRef<HTMLSpanElement>(null);
  const connections = useRef<HTMLDivElement>(null);
  if (opened?.id === "off" && isTurnedOff(state, opened.seenFailure)) setOpened(null);
  const close = () => setOpened(null);
  const toState = () => stateButton.current ?? stateTitle.current;
  return (
    <>
      <Header>
        {!state.isOn ? (
          <About />
        ) : computer === null ? (
          <T>Your bots work under a hidden account of this computer.</T>
        ) : (
          <T>Your bots work under a hidden account of this server.</T>
        )}
      </Header>
      <SettingsSection {...setting("app-protection")} title={gt`State`}>
        <StateRow
          state={state}
          computer={computer}
          fullAccess={props.fullAccess}
          button={stateButton}
          title={stateTitle}
          onProtect={() => setOpened({ id: "protect" })}
          onTurnOff={() =>
            setOpened({ id: "off", seenFailure: state.setup.turnOff?.failure?.at ?? null })
          }
        />
      </SettingsSection>
      {state.isOn ? (
        <div ref={connections} tabIndex={-1} className="outline-none">
          <SettingsSection title={gt`Your bots’ connections`}>
            {botsConnections(state).map((connection) => (
              <ConnectionRow
                key={connection.id}
                connection={connection}
                onConnect={() => setOpened({ id: "protect", connect: connection.id })}
                onDisconnect={() => setOpened({ id: "gitHub" })}
              />
            ))}
          </SettingsSection>
        </div>
      ) : null}
      <AppsSection environmentId={environmentId} />
      <p className="px-3 text-sm text-muted-foreground sm:px-4">
        <T>
          What protection covers, and what it does not:{" "}
          <InlineButton onClick={() => setOpened({ id: "limits" })}>
            <span className="underline underline-offset-4">learn more</span>
          </InlineButton>
        </T>
      </p>
      {opened?.id === "protect" ? (
        <ProtectDialog
          environmentId={environmentId}
          state={state}
          {...(opened.connect === undefined ? {} : { connect: opened.connect })}
          finalFocus={() =>
            opened.connect === undefined
              ? toState()
              : (connections.current?.querySelector<HTMLElement>(
                  `[data-connection="${opened.connect}"] button`,
                ) ?? connections.current)
          }
          onClose={close}
        />
      ) : opened?.id === "off" ? (
        <TurnOffDialog
          environmentId={environmentId}
          state={state}
          computer={computer}
          seenFailure={opened.seenFailure}
          finalFocus={toState}
          onClose={close}
        />
      ) : opened?.id === "gitHub" ? (
        <DisconnectGitHubDialog
          environmentId={environmentId}
          finalFocus={() =>
            connections.current?.querySelector<HTMLElement>('[data-connection="gitHub"] button') ??
            connections.current
          }
          onClose={close}
        />
      ) : opened?.id === "limits" ? (
        <LimitsDialog onClose={close} />
      ) : null}
    </>
  );
}

/** "since December 23", with its year once it is another one. */
function useSince(since: string | null) {
  const locale = useLocale();
  const [thisYear] = useState(() => new Date().getFullYear());
  const date = since === null ? Number.NaN : Date.parse(since);
  if (Number.isNaN(date)) return null;
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    ...(new Date(date).getFullYear() === thisYear ? {} : { year: "numeric" }),
  }).format(date);
}

function StateRow(props: {
  readonly state: BotProtectionState;
  readonly computer: string | null;
  readonly fullAccess: ReadonlyArray<string>;
  readonly button: RefObject<HTMLButtonElement | null>;
  readonly title: RefObject<HTMLSpanElement | null>;
  readonly onProtect: () => void;
  readonly onTurnOff: () => void;
}) {
  const { button, computer, fullAccess, state, title: titleRef } = props;
  const { setup } = state;
  const since = useSince(state.since);
  const isTurningOff = setup.turnOff?.step === "applying";
  const rest = leftover(state);
  const keysLeft = setup.turnOff?.gitHubKeysLeft ?? [];
  const byCommand = !state.isOn && !isTurningOff && setup.turnOn === "command";
  const title = isTurningOff ? (
    <T>Turning protection off</T>
  ) : state.isOn ? (
    <T context="protection of the apps">On</T>
  ) : computer !== null && setup.turnOn !== "none" ? (
    <T context="protection of the apps">Off on this server</T>
  ) : (
    <T context="protection of the apps">Off</T>
  );
  return (
    <SettingsRow
      title={
        <span ref={titleRef} tabIndex={-1} role="status" className="flex items-center gap-2">
          {isTurningOff ? (
            <Spinner aria-hidden role={undefined} size="xs" />
          ) : (
            <span
              aria-hidden
              className={cn(
                "size-2 shrink-0 rounded-full",
                isProtected(state) ? "bg-success" : "bg-warning",
              )}
            />
          )}
          {title}
        </span>
      }
      description={
        isTurningOff ? (
          <T>Your bots are going back to your account.</T>
        ) : state.isOn && !isProtected(state) ? (
          <T>
            Protection doesn’t hold in WSL: your bots may reach your files and apps. Turn it off.
          </T>
        ) : state.isOn ? (
          since === null ? (
            <T>Your bots can only touch your apps with what you give them.</T>
          ) : (
            <T>
              Since <Var>{since}</Var>. Your bots can only touch your apps with what you give them.
            </T>
          )
        ) : (
          <>
            <Beyond names={fullAccess} />{" "}
            {setup.turnOn === "none" ? (
              <T>Yunoo can’t protect your apps on this computer yet.</T>
            ) : !byCommand ? null : computer === null ? (
              <T>
                To protect this computer, run this command in its terminal. It asks for sudo once.
              </T>
            ) : (
              <T>
                To protect this server, run this command in its terminal. It asks for sudo once.
              </T>
            )}
          </>
        )
      }
      status={
        byCommand ? (
          <code className="mt-1.5 inline-block rounded-md bg-muted px-2.5 py-1.5 font-mono text-xs text-foreground break-all select-all">
            {setup.command}
          </code>
        ) : undefined
      }
      control={
        isTurningOff ? null : state.isOn ? (
          <Button ref={button} variant="destructive-outline" onClick={props.onTurnOff}>
            <T context="protection, for every bot">Turn off</T>
          </Button>
        ) : setup.turnOn === "none" ? null : byCommand ? (
          <CopyButton primary size="default" icon={<CopyIcon aria-hidden />} text={setup.command}>
            <T>Copy the command</T>
          </CopyButton>
        ) : (
          <Button ref={button} onClick={props.onProtect}>
            <T>Protect my apps</T>
          </Button>
        )
      }
    >
      {isTurningOff || (rest === null && keysLeft.length === 0) ? undefined : (
        <div className="max-sm:pt-2">
          {rest === null ? null : <Leftover {...rest} command={`${setup.command} --off`} />}
          {keysLeft.length === 0 ? null : (
            <p className="pt-1 pb-2 text-xs text-warning-foreground">
              <GitHubKeysLeft kinds={keysLeft} />
            </p>
          )}
        </div>
      )}
    </SettingsRow>
  );
}

/** What the bots in full access can do without protection. */
function Beyond(props: { readonly names: ReadonlyArray<string> }) {
  const botNames = useBotNames();
  const names = botNames(props.names);
  return props.names.length === 0 ? (
    <T>A bot in Full access could use all your apps, beyond what you give it.</T>
  ) : props.names.length === 1 ? (
    <T>
      <Var>{names}</Var> works in Full access: it can use all your apps, beyond what you give it.
    </T>
  ) : (
    <T>
      <Var>{names}</Var> work in Full access: they can use all your apps, beyond what you give them.
    </T>
  );
}

/** What the last time protection went off, or didn't, left for the person to see to. */
function leftover({ isOn, setup }: BotProtectionState) {
  const failure = setup.turnOff?.failure ?? null;
  const left = setup.turnOff?.left ?? null;
  if (failure?.reason === "failed") {
    return { kind: isOn ? ("stillOn" as const) : ("unfinished" as const), detail: failure.detail };
  }
  return !isOn && left !== null ? { kind: "left" as const, detail: left } : null;
}

function Leftover(props: {
  readonly kind: NonNullable<ReturnType<typeof leftover>>["kind"];
  readonly detail: string;
  readonly command: string;
}) {
  const { kind } = props;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 pb-2 text-xs text-warning-foreground">
      <p className="min-w-0 flex-1 basis-64 [overflow-wrap:anywhere]">
        {kind === "stillOn" ? (
          <>
            <T>Yunoo tried to turn it off and could not.</T> {startedMeanwhile}
          </>
        ) : kind === "left" ? (
          <T>Turning it off left something to look at, such as files of your bots.</T>
        ) : (
          <T>
            The bots’ account could not be removed whole. To finish, run in its terminal:{" "}
            <Var>
              <code className="inline-block font-mono select-all">{props.command}</code>
            </Var>
          </T>
        )}
      </p>
      <CopyButton size="sm" text={props.detail}>
        <T>Copy the details</T>
      </CopyButton>
    </div>
  );
}

/** Both lead to the history, which holds the button that cuts every app, or gives them back. */
function AppsSection(props: { readonly environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const gt = useGT();
  const { cut, loaded } = useAppsCut(environmentId);
  // A server from before them.
  if (!useKeepsAppHistory(environmentId)) return null;
  const history = <Link to="/atelier/history" search={{ env: environmentId }} />;
  return (
    <SettingsSection title={gt`Your apps`}>
      <SettingsRow
        title={gt({ context: "what bots did in apps" })`History`}
        description={gt`What your bots did in your apps, these last 30 days.`}
        control={
          <Button variant="ghost" render={history}>
            <T context="verb, opens a page">Open</T>
            <ArrowRightIcon aria-hidden />
          </Button>
        }
      />
      <SettingsRow
        title={cut === null ? gt`Cut all apps` : gt`All apps are cut`}
        description={
          cut === null
            ? gt`Your bots lose access at once to every app connected through Composio, until you restore it.`
            : gt`Your bots can’t use any app connected through Composio, until you restore their access.`
        }
        control={
          // Its place is kept until it is known which of the two it is.
          <span className={cn(!loaded && "invisible")}>
            <Button variant={cut === null ? "destructive-outline" : "default"} render={history}>
              {cut === null ? (
                <T context="cut every app off from the bots">Cut</T>
              ) : (
                <T context="give the bots their apps back">Restore</T>
              )}
            </Button>
          </span>
        }
      />
    </SettingsSection>
  );
}

function ConnectionRow(props: {
  readonly connection: BotsConnection;
  readonly onConnect: () => void;
  readonly onDisconnect: () => void;
}) {
  const { connection } = props;
  const { bots, id, name, signIn } = connection;
  return (
    <SettingsRow
      data-connection={id}
      title={
        <span className="flex items-center gap-2">
          <ConnectionIcon id={id} />
          {name}
        </span>
      }
      description={<ConnectionText connection={connection} />}
      control={
        isMissing(connection) ? (
          <Button onClick={props.onConnect}>
            <ConnectName name={name} isExpired={signIn === "expired"} />
            {signIn === "absent" ? null : <ArrowUpRightIcon aria-hidden />}
          </Button>
        ) : (
          <>
            {bots === null && signIn === "connected" ? (
              <Button size="sm" variant="ghost-muted" onClick={props.onDisconnect}>
                <T>Disconnect</T>
              </Button>
            ) : null}
            <span className="flex h-8 items-center gap-1.5 text-sm text-muted-foreground">
              {signIn === "connected" ? (
                <T context="a sign-in">Connected</T>
              ) : signIn === "checking" ? (
                <>
                  <Spinner aria-hidden role={undefined} size="xs" />
                  <T context="a sign-in">Checking</T>
                </>
              ) : (
                <T context="a sign-in that did not answer">Not checked</T>
              )}
            </span>
          </>
        )
      }
    />
  );
}

function ConnectionText(props: { readonly connection: BotsConnection }) {
  const { bots, signIn } = props.connection;
  const gt = useGT();
  const botNames = useBotNames();
  if (bots === null) {
    return signIn === "expired" ? (
      <T>Connection expired: your bots work, but can’t push their work.</T>
    ) : signIn === "notConnected" ? (
      <T>Not connected: your bots work, but can’t push their work.</T>
    ) : (
      <T>All your bots, to push their work</T>
    );
  }
  const names = botNames(bots.map((bot) => bot.name));
  const count = bots.length;
  switch (signIn) {
    case "expired":
      return gt`${plural({ count }, { one: part`Connection expired: ${{ names }} can’t work.`, other: part`Connection expired: ${{ names }} can’t work.` })}`;
    case "notConnected":
      return gt`${plural({ count }, { one: part`Not connected: ${{ names }} can’t work.`, other: part`Not connected: ${{ names }} can’t work.` })}`;
    case "absent":
      return gt`${plural({ count }, { one: part`Not installed for your bots: ${{ names }} can’t work.`, other: part`Not installed for your bots: ${{ names }} can’t work.` })}`;
    default:
      return names;
  }
}
