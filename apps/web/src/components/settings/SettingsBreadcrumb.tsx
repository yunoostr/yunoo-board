import { Link } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";

import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { useEnvironmentBots } from "../../state/bots";
import { findEnvironmentBot } from "../bots/botAddress.logic";
import { settingsBotFromPath } from "./settingsBotPaths";
import { SETTINGS_SECTION_LABELS } from "./settingsSearch";

const SETTINGS_LABEL = msg("Settings");

const SETTINGS_BREADCRUMB_LABELS: Readonly<Record<string, string>> = {
  ...SETTINGS_SECTION_LABELS,
  "/settings/diagnostics": msg("Diagnostics"),
  "/settings/open-source-licenses": msg("Open source licenses"),
};

export function settingsBreadcrumbLabel(pathname: string): string | null {
  const normalizedPathname = pathname.replace(/\/+$/, "") || "/";
  return SETTINGS_BREADCRUMB_LABELS[normalizedPathname] ?? null;
}

export function SettingsBreadcrumb({ pathname }: { pathname: string }) {
  const gt = useGT();
  const m = useMessages();
  const sectionLabel = settingsBreadcrumbLabel(pathname);
  const settingsBot = settingsBotFromPath(pathname);
  const { entries } = useEnvironmentBots();
  if (settingsBot !== null) {
    const { environmentId, botId } = settingsBot;
    const name =
      environmentId === null
        ? entries.find((entry) => entry.bot.id === botId)?.bot.name
        : findEnvironmentBot(entries, environmentId, botId)?.bot.name;
    return (
      <WorkspaceBreadcrumb ariaLabel={gt`Settings breadcrumb`}>
        <WorkspaceBreadcrumbItem>{m(SETTINGS_LABEL)}</WorkspaceBreadcrumbItem>
        <WorkspaceBreadcrumbSeparator />
        <WorkspaceBreadcrumbItem>
          <Link to="/settings/bots" className="hover:text-foreground">
            {m(SETTINGS_SECTION_LABELS["/settings/bots"])}
          </Link>
        </WorkspaceBreadcrumbItem>
        <WorkspaceBreadcrumbSeparator />
        <WorkspaceBreadcrumbItem current className="truncate">
          {name ?? botId}
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
    );
  }

  return (
    <WorkspaceBreadcrumb ariaLabel={gt`Settings breadcrumb`}>
      {sectionLabel ? (
        <>
          <WorkspaceBreadcrumbItem>{m(SETTINGS_LABEL)}</WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator />
        </>
      ) : null}
      <WorkspaceBreadcrumbItem current className="truncate">
        {m(sectionLabel ?? SETTINGS_LABEL)}
      </WorkspaceBreadcrumbItem>
    </WorkspaceBreadcrumb>
  );
}
