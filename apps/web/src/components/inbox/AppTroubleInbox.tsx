import type { EnvironmentAppTrouble } from "@yunoo/client-runtime/state/appTroubles";
import { Link } from "@tanstack/react-router";
import { AuthSettingsWriteScope, type EnvironmentId, type LostApp } from "@yunoo/contracts";
import { select, useGT, useLocale } from "gt-react";
import { ArrowRightIcon, UnplugIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { appEnvironment } from "~/state/apps";
import { useBotsOf } from "~/state/bots";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { AppEntryPoints, useAppEntryPoints } from "../atelier/apps/appEntryPoints";
import { SignInNote } from "../atelier/apps/AppSignInState";
import { PlanLink, ReconnectApp, useNamesText, useWithoutText } from "../atelier/apps/AppTrouble";
import { useAppsShown } from "../atelier/apps/useAtelierApps";
import { EnvironmentContextChip } from "../EnvironmentContextChip";
import { Button } from "../ui/button";
import { InboxAge } from "./InboxItemParts";

const NOTHING = () => {};

function TroubleIcon(props: { readonly className: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-muted text-warning-foreground",
        props.className,
      )}
    >
      <UnplugIcon className="size-1/2" />
    </span>
  );
}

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

/** What stops the bots' apps, in the list. */
export function AppTroubleRow(props: {
  readonly entry: EnvironmentAppTrouble;
  readonly showEnvironment: boolean;
  readonly selected: boolean;
  readonly onOpen: () => void;
}) {
  const { environmentId, item } = props.entry;
  const text = useTroubleText(props.entry);
  return (
    <li>
      <button
        type="button"
        data-testid={`inbox-${item.id}`}
        aria-current={props.selected ? "true" : undefined}
        onClick={props.onOpen}
        className={cn(
          "flex w-full cursor-pointer items-start gap-2 rounded-lg px-2 py-2.5 text-left text-sm hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
          props.selected && "bg-accent",
        )}
      >
        <span aria-hidden className="flex h-6 w-2 shrink-0 items-center justify-center">
          <span className="size-2 rounded-full bg-info" />
        </span>
        <TroubleIcon className="size-6" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
            <span className="min-w-0 truncate">{text.about}</span>
            <span className="shrink-0">
              <InboxAge createdAt={item.createdAt} />
            </span>
          </span>
          <span className="line-clamp-2 font-semibold wrap-anywhere">{text.title}</span>
          <span className="line-clamp-2 text-xs text-muted-foreground">{text.effect}</span>
          {props.showEnvironment ? (
            <span className="flex items-center gap-2 text-xs">
              <EnvironmentContextChip record={{ environmentId, label: environmentId }} />
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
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

/** What stops the apps, what goes on, and the way out of it. */
export function AppTroubleDetail(props: {
  readonly entry: EnvironmentAppTrouble;
  readonly showEnvironment: boolean;
  /** It left the list while on screen: there is nothing left to do. */
  readonly closed: boolean;
  /** The owner put the message away: the next request opens. */
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { environmentId, item } = props.entry;
  const text = useTroubleText(props.entry);
  const date = new Date(item.createdAt).toLocaleDateString(locale, {
    day: "numeric",
    month: "long",
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 scrollbar-gutter-both md:p-6">
      <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-3">
        <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
          <TroubleIcon className="size-5" />
          <span className="truncate">{text.about}</span>
          {props.showEnvironment ? (
            <EnvironmentContextChip record={{ environmentId, label: environmentId }} />
          ) : null}
        </p>
        <h2 className="text-lg font-semibold wrap-anywhere">{text.title}</h2>
        <div className="flex flex-col gap-2 text-sm leading-relaxed">
          <p>{text.effect}</p>
          {item.kind === "pause" ? (
            <>
              <p>{gt`What Yunoo connects itself goes on: Linear, GitHub and Jira do not use Composio.`}</p>
              <p>{gt`Your apps start again once your plan has calls: at its next renewal, or if you change it. Composio does not give the date.`}</p>
            </>
          ) : item.lost.bots.length > 0 ? (
            <p>{gt`They keep their access for when it is connected again.`}</p>
          ) : null}
          <p className="text-muted-foreground">{gt`Seen on ${{ date }}.`}</p>
        </div>
        {props.closed ? (
          <p role="status" className="text-sm text-muted-foreground">
            {gt`This is settled: there is nothing left to do.`}
          </p>
        ) : item.kind === "pause" ? (
          <PauseActions environmentId={environmentId} at={item.pause.at} onSent={props.onSent} />
        ) : (
          <AppEntryPoints environmentId={environmentId} accounts={[]} refreshAccounts={NOTHING}>
            <Reconnect environmentId={environmentId} lost={item.lost} />
          </AppEntryPoints>
        )}
      </div>
    </div>
  );
}
