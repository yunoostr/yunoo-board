import { msg, useGT, useMessages } from "gt-react";
import {
  ArchiveIcon,
  BotIcon,
  CalendarClockIcon,
  CameraIcon,
  CopyIcon,
  CpuIcon,
  DatabaseIcon,
  FileDiffIcon,
  FlaskConicalIcon,
  FolderIcon,
  GitBranchIcon,
  GlobeIcon,
  InfoIcon,
  KeyboardIcon,
  KeyRoundIcon,
  LayersIcon,
  MessagesSquareIcon,
  MicIcon,
  PaintbrushIcon,
  PlugIcon,
  ServerIcon,
  ShieldIcon,
  SlidersHorizontalIcon,
  SmartphoneIcon,
  StethoscopeIcon,
  UsersIcon,
  VaultIcon,
  WrenchIcon,
  type IconComponent,
} from "~/icons";

import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "../../../lib/workspaceFocus";
import { handleSettingsSectionKeyDown } from "../../settings/settingsSectionNavigation";
import { SETTINGS_NAV_LABELS, type SettingsPath } from "../../settings/settingsSearch";
import { useSettingsSections } from "../../settings/useSettingsNavigation";
import { useSettingsSectionPrefetch } from "../../settings/useSettingsSectionPrefetch";
import { Panel } from "../Panel";
import { useHeldSettingsSections } from "./heldSettingsSections";

const SECTION_ICONS: Readonly<Record<SettingsPath, IconComponent>> = {
  "/settings/general": SlidersHorizontalIcon,
  "/settings/appearance": PaintbrushIcon,
  "/settings/chat": MessagesSquareIcon,
  "/settings/diffs": FileDiffIcon,
  "/settings/keybindings": KeyboardIcon,
  "/settings/voice": MicIcon,
  "/settings/snap-shot": CameraIcon,
  "/settings/bots": BotIcon,
  "/settings/vault": VaultIcon,
  "/settings/app-protection": ShieldIcon,
  "/settings/providers": CpuIcon,
  "/settings/tools": WrenchIcon,
  "/settings/threads": LayersIcon,
  "/settings/browser": GlobeIcon,
  "/settings/devices": SmartphoneIcon,
  "/settings/scheduled-tasks": CalendarClockIcon,
  "/settings/projects": FolderIcon,
  "/settings/source-control": GitBranchIcon,
  "/settings/worktrees": CopyIcon,
  "/settings/composio": PlugIcon,
  "/settings/connections": ServerIcon,
  "/settings/access": UsersIcon,
  "/settings/secrets": KeyRoundIcon,
  "/settings/maintenance": DatabaseIcon,
  "/settings/diagnostics": StethoscopeIcon,
  "/settings/archived": ArchiveIcon,
  "/settings/labs": FlaskConicalIcon,
  "/settings/about": InfoIcon,
};

/** Names the last group, which the current sidebar sets apart without a name. */
const LAST_GROUP_HEADING = msg("Yunoo");

export function SettingsSectionIcon({ to }: { readonly to: SettingsPath }) {
  const Icon = SECTION_ICONS[to];
  return <Icon aria-hidden className="size-4 shrink-0 text-nd-text-muted" />;
}

/** The settings sections, in the panel under the page's name. Only their icons on a phone. */
export function SettingsSectionList({ pathname }: { readonly pathname: string }) {
  const gt = useGT();
  const m = useMessages();
  const preloadSection = useSettingsSectionPrefetch();
  const { navGroups, isActive, openSection } = useSettingsSections(
    pathname,
    useHeldSettingsSections(pathname),
  );
  const navArea = workspaceAreaProps("settings-nav", 0, gt`Settings sections`);

  return (
    <Panel className="w-[calc(var(--sidebar-width)-var(--nd-gap))] shrink-0 max-md:w-14">
      <nav
        {...navArea}
        role="navigation"
        onKeyDown={handleSettingsSectionKeyDown}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden p-2 outline-none"
      >
        {navGroups.map((group, index) => {
          const last = index === navGroups.length - 1;
          return (
            <div key={group.heading}>
              <h3
                id={`settings-nav-group-${index}`}
                className={cn(
                  "px-2.5 pt-2 pb-0.75 text-xs font-normal text-nd-text-faint max-md:sr-only",
                  group.headingHidden && !last && "sr-only",
                )}
              >
                {m(last ? LAST_GROUP_HEADING : group.heading)}
              </h3>
              {/* The heading stays outside the group it names so NVDA does not read the name twice. */}
              <div role="group" aria-labelledby={`settings-nav-group-${index}`}>
                {group.paths.map((to) => {
                  const active = isActive(to);
                  return (
                    <button
                      key={to}
                      type="button"
                      data-settings-section={to}
                      aria-current={active ? "page" : undefined}
                      onPointerEnter={() => preloadSection(to)}
                      onFocus={() => preloadSection(to)}
                      onClick={() => openSection(to)}
                      className={cn(
                        "flex h-6.75 w-full cursor-pointer items-center gap-2.5 rounded-nd-row border border-transparent px-2.25 text-start text-nd-body text-nd-text outline-none hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-md:justify-center max-md:px-0",
                        active &&
                          "border-nd-line-selected bg-nd-selected-in-panel hover:bg-nd-selected-in-panel",
                      )}
                    >
                      <SettingsSectionIcon to={to} />
                      <span className="min-w-0 truncate max-md:sr-only">
                        {m(SETTINGS_NAV_LABELS[to])}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>
    </Panel>
  );
}
