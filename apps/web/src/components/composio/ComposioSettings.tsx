import { isAtomCommandInterrupted } from "@yunoo/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  type ComposioLinkedApp,
  type ComposioStatus,
  type EnvironmentId,
} from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { part, plural, T, useGT, useLocale, Var } from "gt-react";
import { ArrowRightIcon, ArrowUpRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { composioEnvironment } from "~/state/composio";
import type { EnvironmentPresentation } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { useSettingsScope } from "../settings/SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { useSearchableSetting } from "../settings/settingsSearch";
import { managesComposio } from "../settings/useAvailableSettingsSearchItems";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { AppTile, ComposioTile } from "./ComposioLogos";
import { ConnectComposioDialog, useAccountsText, useExpiredText } from "./ConnectComposioDialog";
import { COMPOSIO_PRICING_URL, COMPOSIO_PRIVACY_URL } from "./composioLinks";

const LOGOS_SHOWN = 6;
const NAMES_SHOWN = 4;

export function ComposioSettingsPanel() {
  const setting = useSearchableSetting();
  const { environment } = useSettingsScope();
  return (
    <SettingsPageContainer>
      <header className="flex items-center gap-4 px-3 sm:px-4">
        <ComposioTile className="size-12 shrink-0" />
        <div className="min-w-0 space-y-0.5">
          {/* oxlint-disable-next-line yunoo/no-untranslated-copy -- product name */}
          <h1 className="text-xl font-semibold">Composio</h1>
          <p className="text-sm text-muted-foreground">
            <T>Links your apps to Yunoo: Gmail, Slack, Notion and many others.</T>
          </p>
        </div>
      </header>
      {environment?.connection.phase !== "connected" ? (
        <SettingsSection {...setting("composio-connection")}>
          <p className="px-4 py-3 text-sm text-muted-foreground">
            <T>Connect an environment to manage its Composio key.</T>
          </p>
        </SettingsSection>
      ) : managesComposio(environment) ? (
        <ComposioConnection key={environment.environmentId} environment={environment} />
      ) : (
        <SettingsSection {...setting("composio-connection")}>
          <p className="px-4 py-3 text-sm text-muted-foreground">
            <T>
              Apps are turned off on <Var>{environment.label}</Var>. Turn them on in{" "}
              <Link to="/settings/labs" className="underline underline-offset-2">
                Labs
              </Link>
              .
            </T>
          </p>
        </SettingsSection>
      )}
    </SettingsPageContainer>
  );
}

function ComposioConnection(props: { readonly environment: EnvironmentPresentation }) {
  const { environmentId, label } = props.environment;
  const setting = useSearchableSetting();
  const gt = useGT();
  const status = useEnvironmentQuery(composioEnvironment.status({ environmentId, input: {} }));
  // Without this right the page only shows where things stand.
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const [open, setOpen] = useState<"connect" | "change" | "disconnect" | null>(null);
  const current = status.data;
  const hasKey = current !== null && current.state !== "none";
  return (
    <>
      <SettingsSection {...setting("composio-connection")} title={gt`Connection`}>
        {current === null ? (
          <SettingsRow
            title={status.error === null ? gt`Checking` : gt`State unknown`}
            description={status.error ?? gt`Reading the state of the connection.`}
          />
        ) : (
          <SettingsRow
            title={<StateTitle state={current.state} />}
            description={<StateDescription status={current} environmentLabel={label} />}
            control={
              !canManage ? null : hasKey ? (
                <>
                  <Button size="sm" variant="outline" onClick={() => setOpen("change")}>
                    <T>Change the key</T>
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive-outline"
                    onClick={() => setOpen("disconnect")}
                  >
                    <T>Disconnect</T>
                  </Button>
                </>
              ) : (
                <Button size="sm" onClick={() => setOpen("connect")}>
                  <T>Connect Composio</T>
                </Button>
              )
            }
          />
        )}
        {hasKey && current.linked.apps.length > 0 ? (
          <SettingsRow
            title={gt`Your apps`}
            description={<AppNames apps={current.linked.apps} />}
            control={
              <Button
                size="sm"
                variant="ghost"
                render={<Link to="/atelier" search={{ env: environmentId, tab: "apps" }} />}
              >
                <T>Open the Atelier</T>
                <ArrowRightIcon aria-hidden className="rtl:rotate-180" />
              </Button>
            }
          />
        ) : null}
        {hasKey ? <CallsRow count={current.callsThisMonth} /> : null}
        <SettingsRow
          title={gt`What goes through Composio`}
          description={
            <T>
              When a bot uses an app, the request goes through Composio's servers, which keep a
              history of the calls.
            </T>
          }
          control={
            <ExternalLink href={COMPOSIO_PRIVACY_URL}>
              <T>What they keep</T>
            </ExternalLink>
          }
        />
      </SettingsSection>
      {canManage && (open === "connect" || open === "change") ? (
        <ConnectComposioDialog
          mode={open}
          environmentId={environmentId}
          environmentLabel={label}
          onClose={() => setOpen(null)}
        />
      ) : null}
      <DisconnectDialog
        open={canManage && open === "disconnect"}
        environmentId={environmentId}
        environmentLabel={label}
        apps={current?.linked.apps ?? []}
        onClose={() => setOpen(null)}
      />
    </>
  );
}

function ExternalLink(props: { readonly href: string; readonly children: ReactNode }) {
  return (
    <Button
      size="sm"
      variant="ghost"
      render={<a href={props.href} target="_blank" rel="noreferrer" />}
    >
      {props.children}
      <ArrowUpRightIcon aria-hidden />
    </Button>
  );
}

const DOTS: Readonly<Record<ComposioStatus["state"], string>> = {
  none: "bg-muted-foreground/40",
  checking: "bg-muted-foreground/40",
  connected: "bg-success",
  stale: "bg-warning",
  "rejected-key": "bg-destructive",
  "missing-permission": "bg-destructive",
  unreadable: "bg-destructive",
};

function StateTitle(props: { readonly state: ComposioStatus["state"] }) {
  const gt = useGT();
  const text = (): string => {
    switch (props.state) {
      case "none":
        return gt`Not connected`;
      case "checking":
        return gt({ context: "a connection is being checked" })`Checking`;
      case "connected":
        return gt({ context: "Composio is connected" })`Connected`;
      case "stale":
        return gt`No answer from Composio`;
      case "rejected-key":
        return gt`Key refused`;
      case "missing-permission":
        return gt`Key without the permissions it needs`;
      case "unreadable":
        return gt`Key unreadable`;
    }
  };
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOTS[props.state])} />
      {text()}
    </span>
  );
}

function StateDescription(props: {
  readonly status: ComposioStatus;
  readonly environmentLabel: string;
}) {
  const { status } = props;
  const gt = useGT();
  const locale = useLocale();
  const accountsText = useAccountsText();
  const expiredText = useExpiredText();
  const environment = props.environmentLabel;

  const sentences: Array<string> = [];
  const count = status.linked.apps.length;
  const apps = gt`${plural({ count }, { one: part`${{ count }} app`, other: part`${{ count }} apps` })}`;
  const accounts = accountsText(status.linked.apps.reduce((total, app) => total + app.accounts, 0));
  switch (status.state) {
    case "none":
      return gt`Connect Composio to let your bots use your apps.`;
    case "unreadable":
      return gt`${{ environment }} could not read its key file, so your bots cannot use your apps. Enter the key again.`;
    case "rejected-key":
      sentences.push(
        gt`Composio no longer accepts this key: your bots cannot use your apps until you change it.`,
      );
      break;
    case "missing-permission":
      sentences.push(
        gt`Composio does not let this key read your apps. Change it for one with every permission.`,
      );
      break;
    case "stale":
      sentences.push(gt`Yunoo could not read your apps just now. It tries again every 30 seconds.`);
      break;
    case "checking":
      sentences.push(gt`Yunoo is asking Composio about your apps.`);
      break;
    case "connected":
      if (count > 0) sentences.push(gt`${{ apps }}, ${{ accounts }}.`);
      else if (status.linked.expired === 0) sentences.push(gt`No app is connected yet.`);
      if (status.linked.expired > 0) sentences.push(expiredText(status.linked.expired));
      break;
  }
  if (status.keySavedAt !== null) {
    const date = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(status.keySavedAt);
    sentences.push(gt`Key saved on ${{ environment }} on ${{ date }}.`);
  }
  return sentences.join(" ");
}

/** The first names in full, the rest as a number. */
function useNamesText() {
  const gt = useGT();
  const locale = useLocale();
  return (apps: ReadonlyArray<ComposioLinkedApp>) => {
    const count = apps.length - NAMES_SHOWN;
    const names = apps.map((app) => app.name);
    // One app is not worth hiding.
    const shown = count > 1 ? [...names.slice(0, NAMES_SHOWN), gt`${{ count }} other apps`] : names;
    return new Intl.ListFormat(locale, { type: "conjunction" }).format(shown);
  };
}

function AppNames(props: { readonly apps: ReadonlyArray<ComposioLinkedApp> }) {
  const namesText = useNamesText();
  return (
    <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 pt-1">
      <span className="flex gap-1">
        {props.apps.slice(0, LOGOS_SHOWN).map((app) => (
          <AppTile key={app.slug} slug={app.slug} name={app.name} className="size-6 rounded-md" />
        ))}
      </span>
      <span className="min-w-0 wrap-anywhere">{namesText(props.apps)}</span>
    </span>
  );
}

function CallsRow(props: { readonly count: number | null }) {
  const gt = useGT();
  const locale = useLocale();
  return (
    <SettingsRow
      title={gt`Your bots' calls this month`}
      description={
        <T>
          Counted by Yunoo. The limit depends on your Composio plan:{" "}
          <a
            href={COMPOSIO_PRICING_URL}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            see the plans
          </a>
          .
        </T>
      }
      control={
        <span className="text-sm font-medium tabular-nums">
          {props.count === null
            ? gt`Could not be counted`
            : new Intl.NumberFormat(locale).format(props.count)}
        </span>
      }
    />
  );
}

function DisconnectDialog(props: {
  readonly open: boolean;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly apps: ReadonlyArray<ComposioLinkedApp>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const apps = useNamesText()(props.apps);
  const disconnect = useAtomCommand(composioEnvironment.disconnect, { reportFailure: false });
  const [state, setState] = useState<"idle" | "running" | "failed">("idle");
  const close = () => {
    setState("idle");
    props.onClose();
  };
  const confirm = async () => {
    setState("running");
    const result = await disconnect({ environmentId: props.environmentId, input: {} });
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) close();
    else setState("failed");
  };
  return (
    <AlertDialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open && state !== "running") close();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Disconnect Composio?</T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {props.apps.length === 0
              ? gt`Your bots will no longer use apps through Composio.`
              : gt`${plural({ count: props.apps.length }, { one: part`${{ apps }} leaves the Atelier and your bots' tools.`, other: part`${{ apps }} leave the Atelier and your bots' tools.` })}`}
          </AlertDialogDescription>
          <p className="text-sm text-muted-foreground">
            <T>
              Your accounts stay at Composio: Yunoo does not delete them. With a key for the same
              account, each bot gets its rights back.
            </T>
          </p>
          {state === "failed" ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              <T>
                <Var>{props.environmentLabel}</Var> did not confirm. Check the state on this page
                before trying again.
              </T>
            </p>
          ) : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={state === "running"} />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            variant="destructive"
            disabled={state === "running"}
            onClick={() => void confirm()}
          >
            <T>Disconnect</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
