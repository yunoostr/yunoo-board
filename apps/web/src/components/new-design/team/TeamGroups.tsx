import {
  addBotGroup,
  moveBotInLayout,
  removeBotGroup,
  renameBotGroup,
} from "@yunoo/client-runtime/state/bots";
import { type BotGroup, BotGroupId, type BotId, type BotLayout } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { EllipsisIcon, FolderIcon, PlusIcon, UsersIcon } from "lucide-react";

import { APP_VERSION } from "~/branding";
import { randomUUID } from "~/lib/utils";
import { useEnvironment } from "~/state/environments";
import { BotGroupNameDialog } from "../../bots/BotGroupNameDialog";
import { ServerUpdateButton } from "../../settings/ServerUpdateButton";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../ui/menu";
import { ListRow } from "../ListRow";
import { PageListHeading, PageListItem } from "../PageList";
import { stepBotGroup, type TeamLayout, type TeamPlace } from "./team.logic";

/** What the name dialog is open for, in the `team` of that key. `botId` goes in the new group; null leaves it empty. */
export type GroupNaming =
  | { readonly kind: "new"; readonly team: string; readonly botId: BotId | null }
  | { readonly kind: "rename"; readonly team: string; readonly group: BotGroup };

/** Names a new group or renames one. Kept above the list, which a small window closes. */
export function TeamGroupDialog(props: {
  readonly naming: GroupNaming | null;
  readonly layouts: ReadonlyArray<TeamLayout>;
  readonly onChange: (team: TeamLayout, layout: BotLayout) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { naming } = props;
  return (
    <BotGroupNameDialog
      open={
        naming === null
          ? null
          : naming.kind === "new"
            ? { title: gt`New group`, name: "" }
            : { title: gt`Rename group`, name: naming.group.name }
      }
      onClose={props.onClose}
      onSubmit={(name) => {
        // The order as it is now: another device may have changed it while the dialog was open.
        const team = props.layouts.find((entry) => entry.key === naming?.team);
        if (naming === null || team === undefined) return;
        const { layout } = team;
        if (naming.kind === "rename") {
          props.onChange(team, renameBotGroup(layout, naming.group.id, name));
          return;
        }
        const id = BotGroupId.make(randomUUID());
        const added = addBotGroup(layout, id, name);
        props.onChange(
          team,
          naming.botId === null
            ? added
            : moveBotInLayout(added, naming.botId, id, Number.POSITIVE_INFINITY),
        );
      }}
    />
  );
}

function GroupItem(props: {
  readonly group: BotGroup;
  readonly index: number;
  readonly last: number;
  readonly selected: boolean;
  readonly editable: boolean;
  readonly onSelect: () => void;
  readonly onRename: () => void;
  readonly onStep: (step: -1 | 1) => void;
  readonly onDelete: () => void;
}) {
  const gt = useGT();
  const { group } = props;
  return (
    <div className="group/place relative" data-testid={`team-group-${group.id}`}>
      <PageListItem
        mark={<FolderIcon aria-hidden />}
        // The menu takes the count's place while the row is pointed at.
        count={
          <span className="group-focus-within/place:invisible group-hover/place:invisible group-has-data-popup-open/place:invisible pointer-coarse:me-7 pointer-coarse:visible!">
            {group.botIds.length}
          </span>
        }
        selected={props.selected}
        onSelect={props.onSelect}
      >
        {group.name}
      </PageListItem>
      <Menu>
        <MenuTrigger
          disabled={!props.editable}
          render={
            <button
              type="button"
              aria-label={gt`Actions for the group ${{ name: group.name }}`}
              className="absolute end-1.5 top-1.25 grid size-6 cursor-pointer place-items-center rounded-nd-control text-nd-text-muted opacity-0 outline-none group-hover/place:opacity-100 hover:bg-nd-control hover:text-nd-text focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:hidden data-popup-open:bg-nd-control data-popup-open:opacity-100 pointer-coarse:opacity-100"
            />
          }
        >
          <EllipsisIcon aria-hidden className="size-4" />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={props.onRename}>{gt`Rename group`}</MenuItem>
          <MenuItem disabled={props.index === 0} onClick={() => props.onStep(-1)}>
            {gt({ context: "moves a row one place up in a list" })`Move up`}
          </MenuItem>
          <MenuItem disabled={props.index === props.last} onClick={() => props.onStep(1)}>
            {gt({ context: "moves a row one place down in a list" })`Move down`}
          </MenuItem>
          <MenuSeparator />
          <MenuItem onClick={props.onDelete}>{gt`Delete group`}</MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}

/** Why one machine's groups cannot be changed. */
function LayoutNote(props: { readonly entry: TeamLayout; readonly label: string }) {
  const gt = useGT();
  const { environmentId, status } = props.entry;
  if (status === "failed") {
    return (
      <p className="px-2.5 py-1.5 text-xs text-nd-text-muted">
        {gt`Could not load the order and groups of the bots.`}
      </p>
    );
  }
  return (
    <div className="flex flex-col items-start gap-2 px-2.5 py-1.5 text-xs text-nd-text-muted">
      {gt`Update ${{ environment: props.label }} to ${{ version: APP_VERSION }} to order and group bots.`}
      <ServerUpdateButton
        environmentId={environmentId}
        host={props.label}
        targetVersion={APP_VERSION}
      />
    </div>
  );
}

function EnvironmentGroups(props: {
  readonly entry: TeamLayout;
  /** Several machines or spaces have bots: each one's groups are under its name. */
  readonly named: boolean;
  readonly place: TeamPlace | null;
  readonly onPlace: (place: TeamPlace | null) => void;
  readonly onChange: (team: TeamLayout, layout: BotLayout) => void;
  readonly onNaming: (naming: GroupNaming) => void;
}) {
  const gt = useGT();
  const { environmentId, isPart, key, layout, loaded, space, status } = props.entry;
  const label = useEnvironment(environmentId)?.label ?? gt`the server`;
  const name = space === null ? label : isPart ? `${space.name} · ${label}` : space.name;
  const unavailable = status === "unsupported" || status === "failed";
  return (
    <>
      <PageListHeading>
        {props.named ? name : gt({ context: "groups of bots, a heading" })`Groups`}
      </PageListHeading>
      {layout.groups.map((group, index) => {
        const selected =
          props.place?.environmentId === environmentId && props.place.groupId === group.id;
        return (
          <GroupItem
            key={group.id}
            group={group}
            index={index}
            last={layout.groups.length - 1}
            selected={selected}
            editable={loaded}
            onSelect={() => props.onPlace({ environmentId, groupId: group.id })}
            onRename={() => props.onNaming({ kind: "rename", team: key, group })}
            onStep={(step) => props.onChange(props.entry, stepBotGroup(layout, group.id, step))}
            onDelete={() => {
              if (selected) props.onPlace(null);
              props.onChange(props.entry, removeBotGroup(layout, group.id));
            }}
          />
        );
      })}
      {unavailable ? (
        <LayoutNote entry={props.entry} label={label} />
      ) : (
        <ListRow
          icon={
            <span className="flex size-4.5 shrink-0 items-center justify-center text-nd-text-muted">
              <PlusIcon aria-hidden className="size-4" />
            </span>
          }
          label={gt`New group`}
          disabled={!loaded}
          onClick={() => props.onNaming({ kind: "new", team: key, botId: null })}
        />
      )}
    </>
  );
}

/** The team page's own list: everybody, then each group with what can be done to it. */
export function TeamGroups(props: {
  readonly layouts: ReadonlyArray<TeamLayout>;
  /** Null while it is not known. */
  readonly total: number | null;
  readonly place: TeamPlace | null;
  readonly onPlace: (place: TeamPlace | null) => void;
  readonly onChange: (team: TeamLayout, layout: BotLayout) => void;
  readonly onNaming: (naming: GroupNaming) => void;
}) {
  const gt = useGT();
  return (
    <>
      <PageListItem
        mark={<UsersIcon aria-hidden />}
        count={props.total ?? undefined}
        selected={props.place === null}
        onSelect={() => props.onPlace(null)}
      >
        {gt`All bots`}
      </PageListItem>
      {props.layouts.map((entry) => (
        <EnvironmentGroups
          key={entry.key}
          entry={entry}
          named={props.layouts.length > 1}
          place={props.place}
          onPlace={props.onPlace}
          onChange={props.onChange}
          onNaming={props.onNaming}
        />
      ))}
    </>
  );
}
