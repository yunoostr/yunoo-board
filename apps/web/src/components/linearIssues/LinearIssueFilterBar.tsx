import {
  LINEAR_COMPLETED_ISSUES,
  LINEAR_GROUPINGS,
  LINEAR_ME,
  LINEAR_ORDERINGS,
  LINEAR_PRIORITIES,
  linearStatusChoices,
  type LinearCompletedIssues,
  type LinearFilterField,
  type LinearFilterValue,
  type LinearIssueCondition,
  type LinearIssueGrouping,
  type LinearIssueOrdering,
} from "@yunoo/client-runtime/linear-issues";
import type { LinearWorkspace } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { ListFilterIcon, SlidersHorizontalIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { useYunooIssueLabels } from "../yunooIssues/useYunooIssueLabels";
import { LINEAR_PRIORITY_LEVEL, LinearPriorityIcon, LinearStatusIcon } from "./LinearIssueRow";

/** One entry of a filter menu; several values when one name stands for several records. */
interface Choice {
  readonly key: string;
  readonly name: string;
  readonly values: ReadonlyArray<LinearFilterValue>;
  readonly icon?: ReactNode;
}

const valuesOf = (conditions: ReadonlyArray<LinearIssueCondition>, field: LinearFilterField) =>
  conditions.find((condition) => condition.field === field)?.values ?? [];

/** The conditions with one field's values replaced; no values drop the condition. */
function withCondition(
  conditions: ReadonlyArray<LinearIssueCondition>,
  field: LinearFilterField,
  values: ReadonlyArray<LinearFilterValue>,
): ReadonlyArray<LinearIssueCondition> {
  const others = conditions.filter((condition) => condition.field !== field);
  return values.length === 0 ? others : [...others, { field, values }];
}

/** Each record once by name, so a label every team has is one choice. */
function byName(
  records: ReadonlyArray<{ readonly id: string; readonly name: string }>,
): ReadonlyArray<Choice> {
  const named = new Map<string, Array<string>>();
  for (const record of records)
    named.set(record.name, [...(named.get(record.name) ?? []), record.id]);
  return [...named]
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([name, values]) => ({ key: values.join(","), name, values }));
}

export function LinearIssueFilterBar(props: {
  readonly workspace: LinearWorkspace;
  readonly conditions: ReadonlyArray<LinearIssueCondition>;
  readonly onConditions: (conditions: ReadonlyArray<LinearIssueCondition>) => void;
}) {
  const gt = useGT();
  const names = useYunooIssueLabels();
  const { workspace, conditions } = props;
  const users = workspace.users
    .filter((user) => user.active || user.id === workspace.viewerId)
    .toSorted((left, right) => left.name.localeCompare(right.name));
  const projects = new Map(workspace.projects.map((project) => [project.id, project]));
  const people = (none: string): ReadonlyArray<Choice> => [
    { key: "me", name: gt`Me`, values: [LINEAR_ME] },
    { key: "none", name: none, values: [null] },
    ...users.map((user) => ({ key: user.id, name: user.name, values: [user.id] })),
  ];
  const statuses = linearStatusChoices(workspace.states);
  const statusTypes: Record<string, string> = {
    triage: gt`Triage`,
    backlog: gt`Backlog`,
    unstarted: gt`Unstarted`,
    started: gt`Started`,
    completed: gt`Completed`,
    canceled: gt`Canceled`,
  };

  const facets: ReadonlyArray<{
    readonly field: LinearFilterField;
    readonly name: string;
    /** Choices under a heading each, or one list. */
    readonly sections: ReadonlyArray<{
      readonly title?: string;
      readonly choices: ReadonlyArray<Choice>;
    }>;
  }> = [
    {
      field: "state",
      name: gt`Status`,
      sections: [...new Set(statuses.map((choice) => choice.type))].map((type) => ({
        title: statusTypes[type] ?? type,
        choices: statuses
          .filter((choice) => choice.type === type)
          .map((choice) => ({
            key: `${choice.type}:${choice.name}`,
            name: choice.name,
            values: choice.stateIds,
            icon: <LinearStatusIcon type={choice.type} color={choice.color} />,
          })),
      })),
    },
    { field: "assignee", name: gt`Assignee`, sections: [{ choices: people(gt`No assignee`) }] },
    {
      field: "label",
      name: gt`Label`,
      sections: [
        {
          choices: [
            { key: "none", name: gt`No label`, values: [null] },
            ...byName(workspace.labels.filter((label) => !label.isGroup)),
          ],
        },
      ],
    },
    {
      field: "project",
      name: gt`Project`,
      sections: [
        {
          choices: [
            { key: "none", name: gt`No project`, values: [null] },
            ...workspace.projects
              .toSorted((left, right) => left.sortOrder - right.sortOrder)
              .map((project) => ({ key: project.id, name: project.name, values: [project.id] })),
          ],
        },
      ],
    },
    {
      field: "milestone",
      name: gt`Milestone`,
      sections: [
        {
          choices: [
            { key: "none", name: gt`No milestone`, values: [null] },
            ...workspace.milestones.map((milestone) => ({
              key: milestone.id,
              name: `${projects.get(milestone.projectId)?.name ?? ""} › ${milestone.name}`,
              values: [milestone.id],
            })),
          ],
        },
      ],
    },
    {
      field: "priority",
      name: gt`Priority`,
      sections: [
        {
          choices: LINEAR_PRIORITIES.map((priority) => ({
            key: String(priority),
            name: names.priority[LINEAR_PRIORITY_LEVEL[priority] ?? "none"],
            values: [priority],
            icon: <LinearPriorityIcon priority={priority} />,
          })),
        },
      ],
    },
    {
      field: "team",
      name: gt`Team`,
      sections: [
        {
          choices: workspace.teams.map((team) => ({
            key: team.id,
            name: team.name,
            values: [team.id],
          })),
        },
      ],
    },
    {
      field: "cycle",
      name: gt`Cycle`,
      sections: [
        {
          choices: [
            { key: "none", name: gt`No cycle`, values: [null] },
            ...workspace.cycles.map((cycle) => ({
              key: cycle.id,
              name: cycle.name ?? gt`Cycle ${{ number: cycle.number }}`,
              values: [cycle.id],
            })),
          ],
        },
      ],
    },
    { field: "creator", name: gt`Created by`, sections: [{ choices: people(gt`No creator`) }] },
  ];
  // A facet with nothing but "none" to pick, as cycles in a workspace without them, stays out.
  const shown = facets.filter(
    (facet) =>
      facet.sections.flatMap((section) => section.choices).filter((choice) => choice.key !== "none")
        .length > (facet.field === "team" ? 1 : 0),
  );
  const chips = shown.flatMap((facet) => {
    const picked = valuesOf(conditions, facet.field);
    if (picked.length === 0) return [];
    const choices = facet.sections.flatMap((section) => section.choices);
    const named = choices
      .filter((choice) => choice.values.some((value) => picked.includes(value)))
      .map((choice) => choice.name);
    return [{ field: facet.field, name: facet.name, values: named }];
  });

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="linear-issue-filters">
      <Menu>
        <MenuTrigger render={<Button variant="outline" size="sm" />}>
          <ListFilterIcon aria-hidden />
          <T>Filter</T>
        </MenuTrigger>
        <MenuPopup align="start">
          {shown.map((facet) => {
            const picked = valuesOf(conditions, facet.field);
            return (
              <MenuSub key={facet.field}>
                <MenuSubTrigger>{facet.name}</MenuSubTrigger>
                <MenuSubPopup className="max-h-80">
                  {facet.sections.map((section, index) => (
                    <MenuGroup key={section.title ?? index}>
                      {section.title === undefined ? null : (
                        <MenuGroupLabel>{section.title}</MenuGroupLabel>
                      )}
                      {section.choices.map((choice) => {
                        const checked = choice.values.every((value) => picked.includes(value));
                        return (
                          <MenuCheckboxItem
                            key={choice.key}
                            checked={checked}
                            onCheckedChange={() =>
                              props.onConditions(
                                withCondition(
                                  conditions,
                                  facet.field,
                                  checked
                                    ? picked.filter((value) => !choice.values.includes(value))
                                    : [...picked, ...choice.values],
                                ),
                              )
                            }
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              {choice.icon}
                              <span className="truncate">{choice.name}</span>
                            </span>
                          </MenuCheckboxItem>
                        );
                      })}
                    </MenuGroup>
                  ))}
                </MenuSubPopup>
              </MenuSub>
            );
          })}
        </MenuPopup>
      </Menu>
      {chips.map((chip) => (
        <span
          key={chip.field}
          data-testid="linear-issue-filter-chip"
          className="inline-flex h-7 max-w-80 items-center gap-1.5 rounded-full border bg-muted/40 ps-3 pe-1 text-xs"
        >
          <span className="text-muted-foreground">{chip.name}</span>
          <span className="truncate font-medium">{chip.values.join(", ")}</span>
          <button
            type="button"
            aria-label={gt`Remove the ${{ filter: chip.name }} filter`}
            className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => props.onConditions(withCondition(conditions, chip.field, []))}
          >
            <XIcon aria-hidden className="size-3" />
          </button>
        </span>
      ))}
    </div>
  );
}

export function LinearIssueDisplayMenu(props: {
  readonly grouping: LinearIssueGrouping;
  /** The board's rows; null on a list, which has none. */
  readonly subGrouping: LinearIssueGrouping | null;
  readonly ordering: LinearIssueOrdering;
  readonly completed: LinearCompletedIssues;
  readonly emptyGroups: boolean;
  readonly onChange: (patch: {
    readonly grouping?: LinearIssueGrouping;
    readonly subGrouping?: LinearIssueGrouping;
    readonly ordering?: LinearIssueOrdering;
    readonly completed?: LinearCompletedIssues;
    readonly emptyGroups?: boolean;
  }) => void;
}) {
  const gt = useGT();
  const groupings: Record<LinearIssueGrouping, string> = {
    status: gt`Status`,
    assignee: gt`Assignee`,
    project: gt`Project`,
    priority: gt`Priority`,
    label: gt`Label`,
    milestone: gt`Milestone`,
    cycle: gt`Cycle`,
    none: gt`No grouping`,
  };
  const orderings: Record<LinearIssueOrdering, string> = {
    priority: gt`Priority`,
    updated: gt`Last updated`,
    created: gt`Created`,
    title: gt`Title`,
    manual: gt`Manual`,
  };
  const completed: Record<LinearCompletedIssues, string> = {
    all: gt`All`,
    day: gt`Past day`,
    week: gt`Past week`,
    month: gt`Past month`,
    none: gt`None`,
  };
  const section = <Value extends string>(
    title: string,
    value: Value,
    keys: ReadonlyArray<Value>,
    options: Record<Value, string>,
    onChange: (value: Value) => void,
  ) => (
    <MenuGroup>
      <MenuGroupLabel>{title}</MenuGroupLabel>
      <MenuRadioGroup
        value={value}
        onValueChange={(next) => {
          const found = keys.find((key) => key === next);
          if (found !== undefined) onChange(found);
        }}
      >
        {keys.map((key) => (
          <MenuRadioItem key={key} value={key}>
            {options[key]}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </MenuGroup>
  );
  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline" size="sm" />}>
        <SlidersHorizontalIcon aria-hidden />
        <T>Display</T>
      </MenuTrigger>
      <MenuPopup align="end">
        {section(gt`Grouping`, props.grouping, LINEAR_GROUPINGS, groupings, (grouping) =>
          props.onChange({ grouping }),
        )}
        <MenuSeparator />
        {props.subGrouping === null ? null : (
          <>
            {section(
              gt`Sub-grouping`,
              props.subGrouping,
              LINEAR_GROUPINGS,
              groupings,
              (subGrouping) => props.onChange({ subGrouping }),
            )}
            <MenuSeparator />
          </>
        )}
        {section(gt`Ordering`, props.ordering, LINEAR_ORDERINGS, orderings, (ordering) =>
          props.onChange({ ordering }),
        )}
        <MenuSeparator />
        {section(
          gt`Completed issues`,
          props.completed,
          LINEAR_COMPLETED_ISSUES,
          completed,
          (value) => props.onChange({ completed: value }),
        )}
        <MenuSeparator />
        <MenuCheckboxItem
          checked={props.emptyGroups}
          onCheckedChange={(emptyGroups) => props.onChange({ emptyGroups })}
        >
          <T>Show empty groups</T>
        </MenuCheckboxItem>
      </MenuPopup>
    </Menu>
  );
}
