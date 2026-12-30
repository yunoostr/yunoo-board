import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  type BotLayoutStatus,
  addBotGroup,
  moveBotInLayout,
  removeBotGroup,
  renameBotGroup,
} from "@yunoo/client-runtime/state/bots";
import { botListsOfSpaces, wholeBotLayout } from "@yunoo/client-runtime/state/open-space";
import {
  type Bot,
  type BotGroup,
  BotGroupId,
  type BotId,
  type BotLayout,
  type EnvironmentId,
  resolveEnvironmentMachineKind,
} from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { EllipsisIcon, GripVerticalIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { APP_VERSION } from "~/branding";
import { cn, randomUUID } from "~/lib/utils";
import { useBotLayouts, useEnvironmentBots, useSaveBotLayout } from "~/state/bots";
import { useSpaceView } from "~/state/spaces";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { BotGroupNameDialog } from "../bots/BotGroupNameDialog";
import { BotDropList, BotLayoutDnd, UNGROUPED } from "../bots/BotLayoutDnd";
import { BotsEmptyState } from "../bots/BotsEmptyState";
import { DisconnectedEnvironmentNotes } from "../bots/BotEnvironment";
import { StillBotAvatar } from "../bots/BotAvatar";
import { SpaceHeading } from "../new-design/spaces/SpaceIcon";
import { ServerUpdateButton } from "./ServerUpdateButton";
import { EnvironmentRow } from "./EnvironmentRow";
import { useSettingsScope } from "./SettingsScopeContext";
import { settingsScopeEnvironmentLabels } from "./settingsScopeAxis";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";

const END = Number.POSITIVE_INFINITY;

function SortableBotRow(props: {
  environmentId: EnvironmentId;
  bot: Bot;
  groupId: BotGroupId | null;
  layout: BotLayout;
  /** False while the saved layout has not arrived: a gesture would start from the default order. */
  editable: boolean;
  /** True when no layout can be saved (a server too old, or that failed): no handle, no menu. */
  unavailable: boolean;
  onChange: (layout: BotLayout) => void;
  onNewGroup: () => void;
}) {
  const gt = useGT();
  const { environmentId, bot, layout } = props;
  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: bot.id, disabled: !props.editable });
  const move = (groupId: BotGroupId | null) =>
    props.onChange(moveBotInLayout(layout, bot.id, groupId, END));
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={isDragging ? "relative z-10 rounded-lg bg-background shadow-md" : undefined}
    >
      <SettingsRow
        data-testid={`settings-bot-${bot.id}`}
        title={
          <span className="flex items-center gap-2">
            {props.unavailable ? null : (
              <span
                ref={setActivatorNodeRef}
                {...listeners}
                aria-hidden
                className={cn(
                  "flex size-5 shrink-0 touch-none items-center justify-center rounded text-muted-foreground/70",
                  props.editable && "cursor-grab hover:text-foreground active:cursor-grabbing",
                )}
              >
                <GripVerticalIcon className="size-3.5" />
              </span>
            )}
            <StillBotAvatar environmentId={environmentId} bot={bot} size={24} />
            {bot.name}
          </span>
        }
        description={bot.role === "" ? undefined : bot.role}
        control={
          <div className="flex items-center gap-1">
            {props.unavailable ? null : (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={!props.editable}
                      aria-label={gt`Move ${{ name: bot.name }} to a group`}
                    />
                  }
                >
                  <EllipsisIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuSub>
                    <MenuSubTrigger>
                      <T>Move to group</T>
                    </MenuSubTrigger>
                    <MenuSubPopup>
                      {layout.groups.map((group) => (
                        <MenuItem
                          key={group.id}
                          disabled={group.id === props.groupId}
                          onClick={() => move(group.id)}
                        >
                          {group.name}
                        </MenuItem>
                      ))}
                      <MenuItem disabled={props.groupId === null} onClick={() => move(null)}>
                        <T>No group</T>
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem onClick={props.onNewGroup}>
                        <T>New group…</T>
                      </MenuItem>
                    </MenuSubPopup>
                  </MenuSub>
                </MenuPopup>
              </Menu>
            )}
            <Button
              size="sm"
              variant="outline"
              render={
                <Link
                  to="/settings/bots/$environmentId/$botId"
                  params={{ environmentId, botId: bot.id }}
                />
              }
            >
              {gt`Edit`}
            </Button>
          </div>
        }
      />
    </div>
  );
}

function GroupHeader(props: {
  group: BotGroup;
  editable: boolean;
  onRename: () => void;
  onDelete: () => void;
}) {
  const gt = useGT();
  return (
    <div
      data-testid={`settings-bot-group-${props.group.id}`}
      className="flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium sm:px-4"
    >
      <span className="min-w-0 truncate">{props.group.name}</span>
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={!props.editable}
              aria-label={gt`Actions for the group ${{ name: props.group.name }}`}
            />
          }
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={props.onRename}>
            <T>Rename group</T>
          </MenuItem>
          <MenuItem onClick={props.onDelete}>
            <T>Delete group</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}

/** The bots of one environment, ungrouped first, then each group; drag to rank or to regroup. */
function EnvironmentBotRanking(props: {
  environmentId: EnvironmentId;
  layout: BotLayout;
  /** False until the server has sent the saved layout: nothing can be moved before. */
  loaded: boolean;
  status: BotLayoutStatus;
  /** The environment's name, for the update prompt. */
  environmentLabel: string;
  bots: ReadonlyArray<Bot>;
  /** Saves the order these bots were given. */
  onSave: (layout: BotLayout) => void;
}) {
  const gt = useGT();
  const { environmentId, layout, loaded, status } = props;
  const unavailable = status === "unsupported" || status === "failed";
  const change = (next: BotLayout) => {
    if (loaded) props.onSave(next);
  };
  // `botId` is the bot to put in the group once it exists; null for an empty group.
  const [naming, setNaming] = useState<
    | { readonly kind: "new"; readonly botId: BotId | null }
    | { readonly kind: "rename"; readonly group: BotGroup }
    | null
  >(null);
  const byId = new Map(props.bots.map((bot) => [bot.id, bot]));
  const rows = (ids: ReadonlyArray<BotId>, groupId: BotGroupId | null) =>
    ids.map((id) => {
      const bot = byId.get(id);
      return bot === undefined ? null : (
        <SortableBotRow
          key={id}
          environmentId={environmentId}
          bot={bot}
          groupId={groupId}
          layout={layout}
          editable={loaded}
          unavailable={unavailable}
          onChange={change}
          onNewGroup={() => setNaming({ kind: "new", botId: id })}
        />
      );
    });
  return (
    <BotLayoutDnd layout={layout} disabled={!loaded} onChange={change}>
      <BotDropList container={UNGROUPED} items={layout.ungrouped} as="div">
        {rows(layout.ungrouped, null)}
      </BotDropList>
      {layout.groups.map((group) => (
        <div key={group.id} className="border-t border-border/50">
          <GroupHeader
            group={group}
            editable={loaded}
            onRename={() => setNaming({ kind: "rename", group })}
            onDelete={() => change(removeBotGroup(layout, group.id))}
          />
          <BotDropList container={group.id} items={group.botIds} as="div" className="min-h-2">
            {rows(group.botIds, group.id)}
          </BotDropList>
        </div>
      ))}
      <div className="px-3 py-2 sm:px-4">
        {status === "unsupported" ? (
          <div
            data-testid="settings-bots-layout-unsupported"
            className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
          >
            <span>
              {gt`Update ${{ environment: props.environmentLabel }} to ${{ version: APP_VERSION }} to order and group bots.`}
            </span>
            <ServerUpdateButton
              environmentId={environmentId}
              host={props.environmentLabel}
              targetVersion={APP_VERSION}
            />
          </div>
        ) : status === "failed" ? (
          <p data-testid="settings-bots-layout-failed" className="text-xs text-muted-foreground">
            {gt`Could not load the order and groups of the bots.`}
          </p>
        ) : (
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={!loaded}
            onClick={() => setNaming({ kind: "new", botId: null })}
          >
            <PlusIcon />
            <T>New group</T>
          </Button>
        )}
      </div>
      <BotGroupNameDialog
        open={
          naming === null
            ? null
            : naming.kind === "new"
              ? { title: gt`New group`, name: "" }
              : { title: gt`Rename group`, name: naming.group.name }
        }
        onClose={() => setNaming(null)}
        onSubmit={(name) => {
          if (naming === null) return;
          if (naming.kind === "rename") {
            change(renameBotGroup(layout, naming.group.id, name));
            return;
          }
          const id = BotGroupId.make(randomUUID());
          const withGroup = addBotGroup(layout, id, name);
          change(
            naming.botId === null ? withGroup : moveBotInLayout(withGroup, naming.botId, id, END),
          );
        }}
      />
    </BotLayoutDnd>
  );
}

export function BotsSettings() {
  const gt = useGT();
  const { scope, environments, connectedEnvironments } = useSettingsScope();
  const { entries, answered } = useEnvironmentBots();
  const layouts = useBotLayouts();
  const save = useSaveBotLayout();
  const spaces = useSpaceView();
  const shown = entries.filter((entry) => scope.environmentIds.includes(entry.environmentId));
  // Wait for the environments of this scope only: another one may be slow or offline.
  const loaded =
    connectedEnvironments.length > 0 &&
    connectedEnvironments.every(({ environmentId }) => answered.includes(environmentId));
  const grouped = environments.length > 1;
  // One environment in the scope: New bot opens on it. With a single environment overall that is
  // also its default, so nothing changes.
  const newBotEnvironment = scope.environmentIds.length === 1 ? scope.environmentIds[0] : undefined;

  const ranking = (environmentId: EnvironmentId) => {
    const entry = layouts.find((candidate) => candidate.environmentId === environmentId);
    if (entry === undefined) return null;
    const rankingOf = (layout: BotLayout, onSave: (layout: BotLayout) => void) => (
      <EnvironmentBotRanking
        environmentId={environmentId}
        layout={layout}
        loaded={entry.loaded}
        status={entry.status}
        environmentLabel={
          environments.find((e) => e.environmentId === environmentId)?.label ?? gt`the server`
        }
        bots={shown.filter((entry) => entry.environmentId === environmentId).map((e) => e.bot)}
        onSave={onSave}
      />
    );
    // Settings show every space, whichever is open.
    const lists = botListsOfSpaces({ ...spaces, open: null }, [entry]);
    return lists.length < 2
      ? rankingOf(entry.layout, (layout) => void save(environmentId, layout))
      : lists.map((list) => (
          <div key={list.space.id} className="divide-y divide-border/50">
            <SpaceHeading space={list.space} className="px-3 py-2 sm:px-4" />
            {rankingOf(
              list.layout,
              (layout) => void save(environmentId, wholeBotLayout(list, layout)),
            )}
          </div>
        ));
  };

  return (
    <SettingsPageContainer className="gap-6">
      <DisconnectedEnvironmentNotes only={scope.environmentIds} className="px-3 sm:px-4" />
      {/* Nothing to list while every environment of the scope is down: the notes say why. */}
      {connectedEnvironments.length === 0 && scope.kind !== "unavailable" ? null : (
        <SettingsSection
          id="bots"
          title={gt`Bots`}
          headerAction={
            <Button
              size="sm"
              render={
                <Link
                  to="/bots/new"
                  search={newBotEnvironment === undefined ? {} : { environment: newBotEnvironment }}
                />
              }
            >
              <PlusIcon />
              {gt`New bot`}
            </Button>
          }
        >
          {scope.kind === "unavailable" ? (
            <SettingsRow title={scope.message} />
          ) : loaded && shown.length === 0 ? (
            <BotsEmptyState />
          ) : grouped ? (
            environments.map((environment) => {
              if (!shown.some((entry) => entry.environmentId === environment.environmentId)) {
                return null;
              }
              const { primary, secondary } = settingsScopeEnvironmentLabels(
                environment,
                environments,
              );
              return (
                <div
                  key={environment.environmentId}
                  data-testid={`settings-bots-${environment.environmentId}`}
                  className="divide-y divide-border/50 [&_[data-slot=settings-row]]:rounded-none"
                >
                  <EnvironmentRow
                    kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                    label={primary}
                    subtitle={secondary}
                  />
                  {ranking(environment.environmentId)}
                </div>
              );
            })
          ) : (
            scope.environmentIds.map((environmentId) => (
              <div
                key={environmentId}
                className="divide-y divide-border/50 [&_[data-slot=settings-row]]:rounded-none"
              >
                {ranking(environmentId)}
              </div>
            ))
          )}
        </SettingsSection>
      )}
    </SettingsPageContainer>
  );
}
