import {
  type AppAccount,
  type AppSignIn,
  type AppSignInInput,
  AuthProvidersManageScope,
  type EnvironmentId,
} from "@yunoo/contracts";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { createContext, type ReactNode, use, useEffect, useState } from "react";

import { appEnvironment } from "~/state/apps";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { ConnectComposioDialog } from "../../composio/ConnectComposioDialog";
import { toastManager } from "../../ui/toast";
import { DisconnectAppDialog } from "./DisconnectAppDialog";
import { isConnectionError, useConnectionErrorText } from "./connectionErrorText";
import { OwnAppDialog } from "./OwnAppDialog";
import { openSignIn, reserveSignIn } from "./signInWindow";

type ComposioMode = "connect" | "change";
type NamedApp = {
  readonly slug: string;
  readonly name: string;
  /** It connects through the person's own app at its provider. */
  readonly needsOwnApp: boolean;
};
/** The codes of the person's own app, by field. */
export type AppCodes = NonNullable<AppSignInInput["codes"]>;
type OwnAppSetup = {
  readonly app: NamedApp;
  readonly replaces: string | undefined;
  readonly changing: boolean;
};
/** Giving up on a sign-in, when the server or Composio did not confirm it. */
type CancelNote = "unconfirmed" | "failed";

export interface AppConnections {
  /** The accounts being connected on this server, from any device. */
  readonly signIns: ReadonlyArray<AppSignIn>;
  /** A start the server has not answered yet. */
  readonly isStarting: (app: string, replaces?: string) => boolean;
  /** To call in the click itself. With `replaces`, that account is signed in again. */
  readonly signIn: (app: NamedApp, replaces?: string) => void;
  /** Opens the guide to the person's own app, or to its other codes when `changing` them. */
  readonly setUp: (app: NamedApp, options?: { replaces?: string; changing?: boolean }) => void;
  /** Gives up on the sign-in under way, for codes that were wrong. */
  readonly correct: (app: NamedApp, signIn: AppSignIn) => void;
  readonly reopen: (signIn: AppSignIn) => void;
  readonly cancel: (signIn: AppSignIn) => void;
  readonly cancelNote: (app: string, replaces?: string) => CancelNote | undefined;
  /** Asks first, naming the bots that lose the account. */
  readonly disconnect: (app: NamedApp, account: AppAccount) => void;
}

const Entries = createContext<{
  readonly connectComposio: ((mode: ComposioMode) => void) | null;
  readonly connections: AppConnections | null;
}>({ connectComposio: null, connections: null });

/**
 * Where the Atelier's app buttons lead. Each is null for whoever may not use it, and on a server
 * that does not know it.
 */
export const useAppEntryPoints = () => use(Entries);

const keyOf = (app: string, replaces: string | undefined) => `${app} ${replaces ?? ""}`;
const without = <A,>(all: ReadonlyMap<string, A>, key: string) =>
  new Map([...all].filter(([each]) => each !== key));

function useAppConnections(
  environmentId: EnvironmentId | null,
  refreshAccounts: () => void,
  openSetup: (setup: OwnAppSetup) => void,
  disconnect: AppConnections["disconnect"],
):
  | (AppConnections & {
      readonly connect: (setup: OwnAppSetup, codes: AppCodes | undefined) => Promise<string | null>;
      readonly sayFailed: (app: NamedApp, description: string) => void;
    })
  | null {
  const gt = useGT();
  const errorText = useConnectionErrorText();
  const start = useAtomCommand(appEnvironment.signIn, { reportFailure: false });
  const giveUp = useAtomCommand(appEnvironment.cancelSignIn, { reportFailure: false });
  const query = useEnvironmentQuery(
    environmentId === null ? null : appEnvironment.signIns({ environmentId, input: {} }),
  );
  const [starting, setStarting] = useState<ReadonlyMap<string, true>>(new Map());
  const [notes, setNotes] = useState<ReadonlyMap<string, CancelNote>>(new Map());
  const signIns = query.data ?? [];
  const connected = signIns
    .filter((each) => each.state === "connected")
    .map((each) => each.id)
    .join(" ");
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the server says an account was connected, from any device: its list of accounts is read again
  useEffect(() => {
    if (connected !== "") refreshAccounts();
  }, [connected, refreshAccounts]);
  if (environmentId === null) return null;

  const blocked = () =>
    toastManager.add({
      type: "warning",
      title: gt`The sign-in page did not open`,
      description: gt`Your browser may have blocked it. Use “Reopen” on the app’s page.`,
    });
  const sayFailed = (app: NamedApp, description: string) =>
    toastManager.add({
      type: "error",
      title: gt`${{ name: app.name }} was not connected`,
      description,
    });
  /** What went wrong when the sign-in did not start, or null. */
  const begin = async (app: NamedApp, replaces?: string, codes?: AppCodes) => {
    const key = keyOf(app.slug, replaces);
    if (starting.has(key)) return null;
    const page = reserveSignIn();
    setStarting((all) => new Map(all).set(key, true));
    setNotes((all) => without(all, key));
    const result = await start({
      environmentId,
      input: {
        app: app.slug,
        ...(replaces === undefined ? {} : { replaces }),
        ...(codes === undefined ? {} : { codes }),
      },
    });
    setStarting((all) => without(all, key));
    if (result._tag === "Success") {
      const { url } = result.value;
      if (url === undefined || !(await page.open(url))) blocked();
      return null;
    }
    page.close();
    refreshAccounts();
    const failure = squashAtomCommandFailure(result);
    return {
      text: errorText(result, app.name),
      codesNeeded: isConnectionError(failure) && failure.reason === "codes-needed",
    };
  };
  const signIn = async (app: NamedApp, replaces?: string) => {
    const problem = await begin(app, replaces);
    if (problem === null) return;
    if (problem.codesNeeded) openSetup({ app, replaces, changing: false });
    else sayFailed(app, problem.text);
  };
  const cancel = async (signIn: AppSignIn) => {
    const result = await giveUp({ environmentId, input: { id: signIn.id } });
    const outcome = result._tag === "Success" ? result.value : "failed";
    const key = keyOf(signIn.app, signIn.replaces);
    setNotes((all) =>
      outcome === "unconfirmed" || outcome === "failed"
        ? new Map(all).set(key, outcome)
        : without(all, key),
    );
    // The page then shows a connected account, and nothing of the sign-in.
    if (outcome === "connected") {
      toastManager.add({
        type: "info",
        title: gt`You had already finished signing in`,
        description:
          signIn.replaces === undefined
            ? gt`The account is connected, and no bot has it.`
            : gt`The account is connected again, and your bots kept their access.`,
      });
    }
    return outcome;
  };
  const correct = async (app: NamedApp, signIn: AppSignIn) => {
    const outcome = await cancel(signIn);
    if (outcome === "connected" || outcome === "failed") return;
    openSetup({ app, replaces: signIn.replaces, changing: true });
  };
  return {
    signIns,
    isStarting: (app, replaces) => starting.has(keyOf(app, replaces)),
    signIn: (app, replaces) => void signIn(app, replaces),
    setUp: (app, options) =>
      openSetup({ app, replaces: options?.replaces, changing: options?.changing === true }),
    correct: (app, each) => void correct(app, each),
    connect: async ({ app, replaces }, codes) => (await begin(app, replaces, codes))?.text ?? null,
    sayFailed: (app, description) => void sayFailed(app, description),
    reopen: ({ url }) =>
      void (url === undefined ? Promise.resolve(false) : openSignIn(url)).then((opened) => {
        if (!opened) blocked();
      }),
    cancel: (each) => void cancel(each),
    cancelNote: (app, replaces) => notes.get(keyOf(app, replaces)),
    disconnect,
  };
}

/**
 * Holds what the app buttons open above the lists and the page: the button goes away once it
 * worked, and what it opened stays.
 */
export function AppEntryPoints(props: {
  readonly environmentId: EnvironmentId | null;
  readonly accounts: ReadonlyArray<AppAccount>;
  readonly refreshAccounts: () => void;
  readonly children: ReactNode;
}) {
  const { environmentId, refreshAccounts } = props;
  const environment = useEnvironment(environmentId);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const [mode, setMode] = useState<ComposioMode | null>(null);
  const [leaving, setLeaving] = useState<{
    readonly app: NamedApp;
    readonly account: AppAccount;
  } | null>(null);
  const [setup, setSetup] = useState<OwnAppSetup | null>(null);
  const capabilities = canManage ? environment?.serverConfig?.environment.capabilities : undefined;
  const connections = useAppConnections(
    capabilities?.appSignIn === true ? environmentId : null,
    refreshAccounts,
    setSetup,
    (app, account) => setLeaving({ app, account }),
  );
  return (
    <Entries
      value={{
        connectComposio: capabilities?.composioKey === true ? setMode : null,
        connections,
      }}
    >
      {props.children}
      {mode === null || environment === null ? null : (
        <ConnectComposioDialog
          key={environment.environmentId}
          environmentId={environment.environmentId}
          environmentLabel={environment.label}
          mode={mode}
          onClose={() => setMode(null)}
        />
      )}
      {setup === null || environmentId === null || connections === null ? null : (
        <OwnAppDialog
          key={`${environmentId} ${keyOf(setup.app.slug, setup.replaces)}`}
          environmentId={environmentId}
          app={setup.app}
          changing={setup.changing}
          connect={(codes) => connections.connect(setup, codes)}
          onLateFailure={(text) => connections.sayFailed(setup.app, text)}
          onClose={() => setSetup(null)}
        />
      )}
      {leaving === null || environmentId === null ? null : (
        <DisconnectAppDialog
          key={leaving.account.id}
          environmentId={environmentId}
          name={leaving.app.name}
          ownApp={leaving.app.needsOwnApp}
          account={leaving.account}
          siblings={props.accounts.filter((account) => account.app === leaving.app.slug)}
          onChanged={refreshAccounts}
          onClose={() => setLeaving(null)}
        />
      )}
    </Entries>
  );
}
