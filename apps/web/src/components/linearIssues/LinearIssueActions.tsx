import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import {
  LINEAR_PRIORITIES,
  linearIssueActionChoices,
  type LinearIssueActionChoices,
} from "@yunoo/client-runtime/linear-issues";
import {
  LINEAR_UPDATE_ISSUES_LIMIT,
  type LinearIssue,
  type LinearIssueChange,
  type LinearWorkspace,
} from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react";
import { BoxIcon, CircleDashedIcon, TagIcon, UserRoundIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { PullRequestActorAvatar } from "../pullRequest/pullRequestPresentation";
import { Button } from "../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSearchInput,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "../ui/menu";
import { useYunooIssueLabels } from "../yunooIssues/useYunooIssueLabels";
import { LINEAR_PRIORITY_LEVEL, LinearPriorityIcon, LinearStatusIcon } from "./LinearIssueRow";

export type LinearActionField = "status" | "assignee" | "priority" | "project" | "labels";

/** The keys that open each field's menu on the hovered or selected issues, as in Linear. */
export const LINEAR_ACTION_KEYS: Readonly<Record<string, LinearActionField>> = {
  s: "status",
  a: "assignee",
  p: "priority",
  P: "project",
  l: "labels",
};

/** An open actions menu: on which issues, where, and one field's choices or all of them. */
export interface LinearActionMenuState {
  readonly issueIds: ReadonlyArray<string>;
  readonly anchor: Element | { readonly getBoundingClientRect: () => DOMRect };
  readonly field: LinearActionField | null;
}

/** A point on screen to open a menu at, as a right click gives. */
export const pointAnchor = (x: number, y: number) => ({
  getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }),
});

interface Option {
  readonly key: string;
  /** What the search matches. */
  readonly name: string;
  /** What the menu shows, when not the name. */
  readonly label?: string;
  readonly icon: ReactNode;
  readonly change: LinearIssueChange;
}

/** The one value every issue shares, else undefined. */
function shared<V>(issues: ReadonlyArray<LinearIssue>, pick: (issue: LinearIssue) => V) {
  const values = new Set(issues.map(pick));
  return values.size === 1 ? [...values][0] : undefined;
}

/**
 * Status, assignee, priority, project and labels of one issue or several, as Linear's menus
 * offer them: one field when a key opened it, else each under its own submenu.
 */
export function LinearIssueActionMenu(props: {
  readonly state: LinearActionMenuState;
  readonly workspace: LinearWorkspace;
  readonly issues: ReadonlyArray<LinearIssue>;
  readonly onClose: () => void;
  readonly onChange: (issueIds: ReadonlyArray<string>, change: LinearIssueChange) => void;
}) {
  const gt = useGT();
  const { state, workspace } = props;
  const ids = new Set(state.issueIds);
  const targets = props.issues.filter((issue) => ids.has(issue.id));
  const choices = linearIssueActionChoices(workspace, targets);
  const change = (next: LinearIssueChange) => props.onChange(state.issueIds, next);
  const fields: ReadonlyArray<{
    readonly field: LinearActionField;
    readonly name: string;
    readonly icon: ReactNode;
    readonly shortcut: string;
  }> = [
    { field: "status", name: gt`Status`, icon: <CircleDashedIcon />, shortcut: "S" },
    { field: "assignee", name: gt`Assignee`, icon: <UserRoundIcon />, shortcut: "A" },
    {
      field: "priority",
      name: gt`Priority`,
      icon: <LinearPriorityIcon priority={0} />,
      shortcut: "P",
    },
    { field: "project", name: gt`Project`, icon: <BoxIcon />, shortcut: "⇧P" },
    { field: "labels", name: gt`Labels`, icon: <TagIcon />, shortcut: "L" },
  ];
  const choicesOf = (field: LinearActionField) => (
    <FieldChoices
      field={field}
      choices={choices}
      workspace={workspace}
      targets={targets}
      onChange={change}
    />
  );
  return (
    // A key opens one field's choices at the root, whose search needs a filter scope of its own.
    <MenuPrimitive.FilterProvider filter={null}>
      <Menu open modal={false} onOpenChange={(open) => !open && props.onClose()}>
        <MenuPopup
          anchor={state.anchor}
          align="start"
          aria-label={
            state.field === null
              ? gt`Issue actions`
              : (fields.find((entry) => entry.field === state.field)?.name ?? "")
          }
          className="w-72"
        >
          {state.field === null
            ? fields.map((entry) => (
                <MenuPrimitive.FilterProvider key={entry.field} filter={null}>
                  <MenuSub>
                    <MenuSubTrigger>
                      {entry.icon}
                      <span className="flex-1">{entry.name}</span>
                      <MenuShortcut>{entry.shortcut}</MenuShortcut>
                    </MenuSubTrigger>
                    <MenuSubPopup className="w-72">{choicesOf(entry.field)}</MenuSubPopup>
                  </MenuSub>
                </MenuPrimitive.FilterProvider>
              ))
            : choicesOf(state.field)}
        </MenuPopup>
      </Menu>
    </MenuPrimitive.FilterProvider>
  );
}

function FieldChoices(props: {
  readonly field: LinearActionField;
  readonly choices: LinearIssueActionChoices;
  readonly workspace: LinearWorkspace;
  readonly targets: ReadonlyArray<LinearIssue>;
  readonly onChange: (change: LinearIssueChange) => void;
}) {
  const gt = useGT();
  const names = useYunooIssueLabels();
  const [query, setQuery] = useState("");
  const { choices, targets } = props;
  const needle = query.trim().toLowerCase();
  const matches = (option: Option) => option.name.toLowerCase().includes(needle);
  const search = (label: string) => (
    <MenuSearchInput
      autoFocus
      render={<MenuPrimitive.Input />}
      value={query}
      onChange={(event) => setQuery(event.currentTarget.value)}
      placeholder={label}
      aria-label={label}
    />
  );
  const none = <MenuItem disabled>{gt`No match`}</MenuItem>;

  if (props.field === "labels") {
    const groups = new Map(props.workspace.labels.map((label) => [label.id, label.name]));
    const options = choices.labels
      .map((label) => ({
        label,
        name:
          label.parentId === null
            ? label.name
            : `${groups.get(label.parentId) ?? ""} › ${label.name}`,
      }))
      .filter((option) => option.name.toLowerCase().includes(needle));
    return (
      <>
        {search(gt`Change labels…`)}
        <MenuPrimitive.List>
          {options.map(({ label, name }) => {
            const all = targets.every((issue) => issue.labelIds.includes(label.id));
            return (
              <MenuCheckboxItem
                key={label.id}
                checked={all}
                // Linear's label menu stays open for the next pick.
                closeOnClick={false}
                onCheckedChange={(checked) =>
                  props.onChange(
                    checked ? { addedLabelIds: [label.id] } : { removedLabelIds: [label.id] },
                  )
                }
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: label.color }}
                  />
                  <span className="truncate">{name}</span>
                </span>
              </MenuCheckboxItem>
            );
          })}
          {options.length === 0 ? none : null}
        </MenuPrimitive.List>
      </>
    );
  }

  const { options, current, label } = ((): {
    options: ReadonlyArray<Option>;
    current: string | undefined;
    label: string;
  } => {
    switch (props.field) {
      case "status": {
        const stateIds = new Set(targets.map((issue) => issue.stateId));
        return {
          label: gt`Change status…`,
          options: choices.states.map((choice) => ({
            key: `${choice.type}:${choice.name}`,
            name: choice.name,
            icon: <LinearStatusIcon type={choice.type} color={choice.color} />,
            change: { stateId: choice.stateIds[0] ?? "" },
          })),
          current: choices.states
            .filter((choice) => [...stateIds].every((id) => choice.stateIds.includes(id)))
            .map((choice) => `${choice.type}:${choice.name}`)[0],
        };
      }
      case "assignee": {
        const assignee = shared(targets, (issue) => issue.assigneeId);
        return {
          label: gt`Assign to…`,
          options: [
            {
              key: "none",
              name: gt`No assignee`,
              icon: <UserRoundIcon className="opacity-60" />,
              change: { assigneeId: null },
            },
            ...choices.users.map((user) => ({
              key: user.id,
              name: user.name,
              icon: (
                <PullRequestActorAvatar
                  className="size-4"
                  actor={{
                    login: user.displayName || user.name,
                    name: user.name,
                    avatarUrl: user.avatarUrl,
                  }}
                />
              ),
              change: { assigneeId: user.id },
            })),
          ],
          current: assignee === undefined ? undefined : (assignee ?? "none"),
        };
      }
      case "priority": {
        const priority = shared(targets, (issue) => issue.priority);
        return {
          label: gt`Set priority…`,
          options: [0, ...LINEAR_PRIORITIES.filter((value) => value !== 0)].map((value) => ({
            key: String(value),
            name: names.priority[LINEAR_PRIORITY_LEVEL[value] ?? "none"],
            icon: <LinearPriorityIcon priority={value} />,
            change: { priority: value },
          })),
          current: priority === undefined ? undefined : String(priority),
        };
      }
      case "project": {
        const project = shared(targets, (issue) => issue.projectId);
        const milestone = shared(targets, (issue) => issue.projectMilestoneId);
        return {
          label: gt`Move to project…`,
          options: [
            {
              key: "none",
              name: gt`No project`,
              icon: <BoxIcon className="opacity-60" />,
              change: { projectId: null },
            },
            ...choices.projects.flatMap((entry) => [
              {
                key: entry.id,
                name: entry.name,
                icon: <BoxIcon style={{ color: entry.color }} />,
                // The project an issue is in already changes nothing, its milestone included.
                change: { projectId: entry.id },
              },
              ...choices.milestones
                .filter((candidate) => candidate.projectId === entry.id)
                .map((candidate) => ({
                  key: candidate.id,
                  name: `${entry.name} › ${candidate.name}`,
                  label: candidate.name,
                  icon: <span aria-hidden className="size-4" />,
                  change: { projectMilestoneId: candidate.id },
                })),
            ]),
          ],
          current: project === undefined ? undefined : (milestone ?? project ?? "none"),
        };
      }
    }
  })();
  const visible = options.filter(matches);
  return (
    <>
      {search(label)}
      <MenuPrimitive.List>
        <MenuRadioGroup
          value={current ?? ""}
          onValueChange={(key: string) => {
            const picked = options.find((option) => option.key === key);
            if (picked !== undefined) props.onChange(picked.change);
          }}
        >
          {visible.map((option) => (
            <MenuRadioItem key={option.key} value={option.key} closeOnClick>
              <span className="flex min-w-0 items-center gap-2">
                <span className="flex size-4 shrink-0 items-center justify-center">
                  {option.icon}
                </span>
                <span className={cn("truncate", option.label !== undefined && "ps-4")}>
                  {option.label ?? option.name}
                </span>
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        {visible.length === 0 ? none : null}
      </MenuPrimitive.List>
    </>
  );
}

/** The bar under a list with issues checked: how many, and what to change on all of them. */
export function LinearSelectionBar(props: {
  readonly count: number;
  readonly onAction: (field: LinearActionField, anchor: Element) => void;
  readonly onClear: () => void;
}) {
  const gt = useGT();
  const tooMany = props.count > LINEAR_UPDATE_ISSUES_LIMIT;
  const actions: ReadonlyArray<{ readonly field: LinearActionField; readonly name: string }> = [
    { field: "status", name: gt`Status` },
    { field: "assignee", name: gt`Assignee` },
    { field: "priority", name: gt`Priority` },
    { field: "project", name: gt`Project` },
    { field: "labels", name: gt`Labels` },
  ];
  return (
    <div
      role="toolbar"
      aria-label={gt`Selected issues`}
      className="flex flex-wrap items-center gap-2 border-t bg-background px-4 py-2"
    >
      <span className="me-2 text-sm font-medium tabular-nums">
        {gt`${plural(
          { count: props.count },
          {
            one: part`${{ count: props.count }} issue selected`,
            other: part`${{ count: props.count }} issues selected`,
          },
        )}`}
      </span>
      {actions.map((action) => (
        <Button
          key={action.field}
          variant="outline"
          size="sm"
          disabled={tooMany}
          onClick={(event) => props.onAction(action.field, event.currentTarget)}
        >
          {action.name}
        </Button>
      ))}
      {tooMany ? (
        <span className="text-sm text-muted-foreground">
          {gt`Select at most ${{ limit: LINEAR_UPDATE_ISSUES_LIMIT }} issues to change them together.`}
        </span>
      ) : null}
      <Button
        variant="ghost"
        size="icon-sm"
        className="ms-auto"
        aria-label={gt`Clear selection`}
        onClick={props.onClear}
      >
        <XIcon aria-hidden />
      </Button>
    </div>
  );
}
