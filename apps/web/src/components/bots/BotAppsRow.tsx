import { useNavigate } from "@tanstack/react-router";
import { AuthSettingsWriteScope, type Bot, type EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useServerConfigs } from "~/state/entities";
import { issueTrackerEnvironment } from "~/state/issueTrackers";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScopeDenied } from "~/state/session";
import { sourceControlEnvironment } from "~/state/sourceControl";
import { useAppAccountText } from "../atelier/apps/appAccountText";
import { AppLogo } from "../atelier/apps/AppLogo";
import { useAppsShown, useAtelierApps } from "../atelier/apps/useAtelierApps";
import { Button } from "../ui/button";
import { type BotApp, botApps } from "./botApps.logic";

/** As tall as one app, so the row keeps its height once the first one is read. */
const LINE_CLASS = "flex min-h-[34px] flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground";

function AppLine(props: { readonly entry: BotApp; readonly logos: string | null }) {
  const accountText = useAppAccountText();
  const { account, app, access, blocked } = props.entry;
  const accountName = account === null ? null : accountText(account);
  return (
    <li className="flex min-h-[34px] items-center gap-3">
      <span className="shrink-0">
        <AppLogo app={app} logos={props.logos} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">
          {app.name}
          {accountName === null ? null : (
            <span className="text-muted-foreground"> {accountName}</span>
          )}
        </span>
        {blocked === null ? null : (
          <span className="text-xs text-warning-foreground">
            {blocked === "expired" ? (
              <T>Connection expired</T>
            ) : blocked === "stopped" ? (
              <T>Connection stopped</T>
            ) : blocked === "unchecked" ? (
              <T>Connection to check</T>
            ) : (
              <T>Its file cannot be read: no access until it is repaired</T>
            )}
          </span>
        )}
      </span>
      <span className="shrink-0 text-muted-foreground">
        {access === "read" ? (
          <T context="what a bot may do with an app">Read</T>
        ) : (
          <T context="what a bot may do with an app">Read and write</T>
        )}
      </span>
    </li>
  );
}

/** Reads the very lists the Atelier shows, so both always say the same. */
function BotAppsList(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const gt = useGT();
  const { bot, environmentId } = props;
  const target = { environmentId, input: {} };
  const view = useAtelierApps(environmentId);
  // The view counts these two as read once they fail: an app they hold would go missing unsaid.
  const trackers = useEnvironmentQuery(issueTrackerEnvironment.connections(target));
  const hosts = useEnvironmentQuery(sourceControlEnvironment.discovery(target));
  if (!view.ownLoaded) {
    return (
      <p className={LINE_CLASS}>
        <T>Reading their apps…</T>
      </p>
    );
  }
  const apps = botApps(view, bot.id);
  // Without a key there is nothing to read, which is an answer.
  const incomplete =
    view.error !== null ||
    trackers.error !== null ||
    hosts.error !== null ||
    (view.problem !== null && view.problem !== "no-key");
  return (
    <>
      {apps.length === 0 ? null : (
        <ul className="flex flex-col gap-2">
          {apps.map((entry) => (
            <AppLine key={entry.key} entry={entry} logos={view.logos} />
          ))}
        </ul>
      )}
      {incomplete ? (
        <div role="status" className={LINE_CLASS}>
          <span>
            {apps.length === 0 ? (
              <T>Their apps could not be read.</T>
            ) : (
              <T>This list may be out of date.</T>
            )}
          </span>
          <Button size="sm" variant="outline" onClick={view.refresh}>
            <T>Try again</T>
          </Button>
        </div>
      ) : apps.length === 0 ? (
        <p className={LINE_CLASS}>{gt`${{ name: bot.name }} has no app yet.`}</p>
      ) : null}
    </>
  );
}

/**
 * The apps a bot has, and its level on each; they are given and taken away in the Atelier. Last of
 * its card, so what it reads late moves nothing.
 */
export function BotAppsRow(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const navigate = useNavigate();
  const { bot, environmentId } = props;
  const config = useServerConfigs().get(environmentId);
  const shown = useAppsShown(environmentId);
  const denied = useEnvironmentScopeDenied(environmentId, AuthSettingsWriteScope);
  if (config?.environment.capabilities.apps !== true || config.settings.appsEnabled !== true) {
    return null;
  }
  let content: ReactNode;
  if (shown) content = <BotAppsList environmentId={environmentId} bot={bot} />;
  else {
    content = (
      <p className={LINE_CLASS}>
        {denied ? (
          <T>This device is not allowed to see the apps of your bots.</T>
        ) : (
          <T>Reading their apps…</T>
        )}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2 px-4 py-3 text-sm">
      <div className="flex min-h-8 items-center justify-between gap-4 sm:min-h-7">
        <span className="font-medium">
          <T>Apps</T>
        </span>
        {shown ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void navigate({
                to: "/atelier",
                search: { bot: bot.id, env: environmentId, tab: "apps" },
              })
            }
          >
            <PlusIcon />
            <T>Give an app</T>
          </Button>
        ) : null}
      </div>
      {content}
    </div>
  );
}
