import type { AtelierApp } from "@yunoo/client-runtime/atelier/apps";
import { APP_SIGN_IN_HOSTS, type AppSignIn, type EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";

import { alert } from "../../components/ui/Dialog";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { appEnvironment } from "../../state/apps";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useConnectionErrorText } from "./appTexts";
import { useCanSignIn } from "./useAtelier";

/** Only Composio's own sign-in pages are opened, whatever the server sends. */
export function isAppSignInUrl(url: string): boolean {
  try {
    const { hostname, protocol } = new URL(url);
    return protocol === "https:" && APP_SIGN_IN_HOSTS.has(hostname);
  } catch {
    return false;
  }
}

export const isUnderWay = (signIn: AppSignIn | undefined): signIn is AppSignIn =>
  signIn?.state === "waiting" || signIn?.state === "unanswered";

/** Giving up on a sign-in, when the server or Composio did not confirm it. */
type CancelNote = "unconfirmed" | "failed";

const keyOf = (replaces: string | undefined) => replaces ?? "";
const without = <A>(all: ReadonlyMap<string, A>, key: string): ReadonlyMap<string, A> =>
  new Map([...all].filter(([each]) => each !== key));

/**
 * Connecting accounts to one app: the sign-in happens in the person's browser, the server says how
 * it went, and they come back to the page they left. Null for whoever may not, and on a server
 * that does not know it.
 */
export function useAppConnections(
  environmentId: EnvironmentId,
  app: Pick<AtelierApp, "slug" | "name">,
  refreshAccounts: () => void,
) {
  const gt = useGT();
  const errorText = useConnectionErrorText();
  const canSignIn = useCanSignIn(environmentId);
  const start = useAtomCommand(appEnvironment.signIn, { reportFailure: false });
  const giveUp = useAtomCommand(appEnvironment.cancelSignIn, { reportFailure: false });
  const query = useEnvironmentQuery(
    canSignIn ? appEnvironment.signIns({ environmentId, input: {} }) : null,
  );
  const [starting, setStarting] = useState<ReadonlyMap<string, true>>(new Map());
  const [notes, setNotes] = useState<ReadonlyMap<string, CancelNote>>(new Map());
  const signIns = (query.data ?? []).filter((each) => each.app === app.slug);
  const connected = signIns
    .filter((each) => each.state === "connected")
    .map((each) => each.id)
    .join(" ");
  const readAgain = useEffectEvent(refreshAccounts);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the server says an account was connected, from any device: its list of accounts is read again
  useEffect(() => {
    if (connected !== "") readAgain();
  }, [connected]);
  if (!canSignIn) return null;

  const openPage = async (url: string | undefined) => {
    if (url !== undefined && isAppSignInUrl(url)) {
      if (await tryOpenExternalUrl(url, "provider-auth")) return;
    }
    alert(gt`The sign-in page did not open`, gt`Use “Reopen” on the app’s page.`);
  };
  const begin = async (replaces: string | undefined) => {
    const key = keyOf(replaces);
    if (starting.has(key)) return;
    setStarting((all) => new Map(all).set(key, true));
    setNotes((all) => without(all, key));
    const result = await start({
      environmentId,
      input: { app: app.slug, ...(replaces === undefined ? {} : { replaces }) },
    });
    setStarting((all) => without(all, key));
    if (result._tag === "Success") return openPage(result.value.url);
    refreshAccounts();
    alert(gt`${{ name: app.name }} was not connected`, errorText(result, app.name));
  };
  const cancel = async (signIn: AppSignIn) => {
    const result = await giveUp({ environmentId, input: { id: signIn.id } });
    const outcome = result._tag === "Success" ? result.value : "failed";
    const key = keyOf(signIn.replaces);
    setNotes((all) =>
      outcome === "unconfirmed" || outcome === "failed"
        ? new Map(all).set(key, outcome)
        : without(all, key),
    );
    // The page then shows a connected account, and nothing of the sign-in.
    if (outcome === "connected") {
      alert(
        gt`You had already finished signing in`,
        signIn.replaces === undefined
          ? gt`The account is connected, and no bot has it.`
          : gt`The account is connected again, and your bots kept their access.`,
      );
    }
  };
  return {
    signIns,
    /** The sign-in of a new account, or the one that signs `replaces` in again. */
    signInOf: (replaces?: string) => signIns.find((each) => each.replaces === replaces),
    /** A start the server has not answered yet. */
    isStarting: (replaces?: string) => starting.has(keyOf(replaces)),
    signIn: (replaces?: string) => void begin(replaces),
    reopen: (signIn: AppSignIn) => void openPage(signIn.url),
    cancel: (signIn: AppSignIn) => void cancel(signIn),
    cancelNote: (replaces?: string) => notes.get(keyOf(replaces)),
  };
}

export type AppConnections = NonNullable<ReturnType<typeof useAppConnections>>;
