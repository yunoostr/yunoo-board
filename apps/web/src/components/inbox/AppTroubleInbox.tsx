import type { EnvironmentAppTrouble } from "@yunoo/client-runtime/state/appTroubles";
import { Link } from "@tanstack/react-router";
import { AuthSettingsWriteScope, type EnvironmentId, type LostApp } from "@yunoo/contracts";
import { select, useGT } from "gt-react";
import { ArrowRightIcon } from "~/icons";
import { useState } from "react";

import { appEnvironment } from "~/state/apps";
import { useBotsOf } from "~/state/bots";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAppEntryPoints } from "../atelier/apps/appEntryPoints";
import { SignInNote } from "../atelier/apps/AppSignInState";
import { PlanLink, ReconnectApp, useNamesText, useWithoutText } from "../atelier/apps/AppTrouble";
import { useAppsShown } from "../atelier/apps/useAtelierApps";
import { Button } from "../ui/button";

/** What happened, and what it stops, in the same words in the list and once opened. */
export function useTroubleText({ environmentId, item }: EnvironmentAppTrouble) {
  const gt = useGT();
  const names = useNamesText();
  const without = useWithoutText();
  const { bots } = useBotsOf(environmentId);
  if (item.kind === "pause") {
    const apps = names.apps(item.pause.apps.map((app) => app.name));
    return {
      about: "Composio",
      title: gt`Your Composio plan has no calls left`,
      effect: gt`Paused for all your bots: ${{ apps }}.`,
    };
  }
  const { app: _, name, several, status } = item.lost;
  return {
    about: name,
    title:
      several === true
        ? gt`One of your connections to ${{ name }} has ${select({ status }, { expired: "expired", other: "stopped" })}`
        : gt`The connection to ${{ name }} has ${select({ status }, { expired: "expired", other: "stopped" })}`,
    effect: without(item.lost.bots, bots),
  };
}

export function Reconnect(props: {
  readonly environmentId: EnvironmentId;
  readonly lost: LostApp;
}) {
  const gt = useGT();
  const { connections } = useAppEntryPoints();
  const { environmentId, lost } = props;
  const app = { slug: lost.app, name: lost.name, needsOwnApp: lost.ownApp === true };
  // The page of the app is there for whoever sees the Atelier's apps.
  const hasPage = useAppsShown(environmentId);
  if (connections === null) {
    return (
      <p className="text-sm text-muted-foreground">
        {gt`This device can only read. Reconnect from a device that can manage your connections.`}
      </p>
    );
  }
  return (
    <>
      <div className="flex">
        <ReconnectApp app={app} accountId={lost.id} />
      </div>
      <SignInNote app={app} replaces={lost.id} />
      {hasPage ? (
        <Link
          to="/atelier/apps/$slug"
          params={{ slug: lost.app }}
          search={{ env: environmentId }}
          className="inline-flex items-center gap-1 self-start rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {gt`See ${{ name: lost.name }} in the Atelier`}
          <ArrowRightIcon aria-hidden className="size-3.5" />
        </Link>
      ) : null}
    </>
  );
}

export function PauseActions(props: {
  readonly environmentId: EnvironmentId;
  readonly at: string;
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const { at, environmentId } = props;
  const canDismiss = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const dismiss = useAtomCommand(appEnvironment.dismissPause, { reportFailure: false });
  const [state, setState] = useState<"idle" | "sending" | "failed">("idle");
  const send = async () => {
    setState("sending");
    const result = await dismiss({ environmentId, input: { at } });
    if (result._tag === "Success") props.onSent();
    else setState("failed");
  };
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {canDismiss ? (
          <Button size="sm" disabled={state === "sending"} onClick={() => void send()}>
            {gt`Got it`}
          </Button>
        ) : null}
        <PlanLink />
      </div>
      {state === "failed" ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {gt`Could not save. Try again.`}
        </p>
      ) : null}
    </>
  );
}
