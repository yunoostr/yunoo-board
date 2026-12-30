import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { workspaceAreaProps } from "../../../lib/workspaceFocus";
import { useEnvironmentBots } from "../../../state/bots";
import { AppRouteModal, AppRouteModalClose } from "../../AppRouteModal";
import { findEnvironmentBot } from "../../bots/botAddress.logic";
import { settingsBreadcrumbLabel } from "../../settings/SettingsBreadcrumb";
import { settingsBotFromPath } from "../../settings/settingsBotPaths";
import { SETTINGS_NAV_LABELS, type SettingsPath } from "../../settings/settingsSearch";
import { SETTINGS_DETAIL_PAGE_PARENTS } from "../../settings/useSettingsNavigation";
import { FrameCoverRow } from "../appFrameSlots";
import { Panel } from "../Panel";
import { FramedSettingsHeading } from "./framedSettings";
import { SettingsSearch } from "./SettingsSearch";
import { SettingsSectionList } from "./SettingsSectionList";

/** The open page's name, under a way back when another section leads to it. */
function SettingsHeading({ pathname }: { readonly pathname: string }) {
  const gt = useGT();
  const m = useMessages();
  const { entries } = useEnvironmentBots();
  const settingsBot = settingsBotFromPath(pathname);
  let title = m(settingsBreadcrumbLabel(pathname) ?? gt`Settings`);
  let parent: SettingsPath | undefined = SETTINGS_DETAIL_PAGE_PARENTS[pathname];
  if (settingsBot !== null) {
    const { environmentId, botId } = settingsBot;
    const bot =
      environmentId === null
        ? entries.find((entry) => entry.bot.id === botId)
        : findEnvironmentBot(entries, environmentId, botId);
    title = bot?.bot.name ?? botId;
    parent = "/settings/bots";
  }
  return (
    <header data-slot="nd-settings-heading">
      {parent === undefined ? null : (
        <Link
          to={parent}
          className="mb-1 inline-block rounded-md text-xs text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {m(SETTINGS_NAV_LABELS[parent])}
        </Link>
      )}
      <h1 className="truncate text-xl leading-7 font-semibold text-nd-text">{title}</h1>
    </header>
  );
}

/** Settings in the new frame: the sections in one panel, the open one in the other. */
export function SettingsFrame({
  navPathname,
  pathname,
  tools,
  children,
}: {
  /** Where the person is going, so the list answers at once. */
  readonly navPathname: string;
  /** The page on screen, while the next one loads. */
  readonly pathname: string;
  readonly tools: ReactNode;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const contentArea = workspaceAreaProps("settings", 1, gt`Settings content`);
  return (
    <AppRouteModal label={gt`Settings`} panels>
      <FrameCoverRow>
        <div className="ms-auto flex shrink-0 items-center gap-1">
          {tools}
          <SettingsSearch pathname={navPathname} />
          <div className="md:hidden">
            <AppRouteModalClose />
          </div>
        </div>
      </FrameCoverRow>
      <div className="flex min-h-0 flex-1 gap-(--nd-gap)">
        <SettingsSectionList pathname={navPathname} />
        <Panel className="flex-1">
          <FramedSettingsHeading value={<SettingsHeading pathname={pathname} />}>
            <div
              {...contentArea}
              data-nd-settings
              className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
            >
              {children}
            </div>
          </FramedSettingsHeading>
        </Panel>
      </div>
    </AppRouteModal>
  );
}
