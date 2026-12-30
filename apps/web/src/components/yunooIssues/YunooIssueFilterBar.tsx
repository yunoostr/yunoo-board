import type {
  Bot,
  ProjectId,
  YunooIssueActor,
  YunooIssueAssigneeFilter,
  YunooIssueFilters,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { ListFilterIcon, XIcon } from "lucide-react";

import { Button } from "../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { YunooIssuePriorityIcon, YunooIssueStatusIcon } from "./YunooIssueIcons";
import { useYunooIssueLabels } from "./useYunooIssueLabels";
import {
  YUNOO_ISSUE_PRIORITY_ORDER,
  YUNOO_ISSUE_STATUSES,
} from "@yunoo/client-runtime/yunoo-issues";
import { type YunooIssueFacet, actorKey } from "./yunooIssues.logic";

const sameValue = (left: string | YunooIssueActor | YunooIssueAssigneeFilter, right: typeof left) =>
  typeof left === "string" || typeof right === "string"
    ? left === right
    : actorKey(left) === actorKey(right);

function FacetItem<Value extends string | YunooIssueActor | YunooIssueAssigneeFilter>(props: {
  readonly selected: ReadonlyArray<Value>;
  readonly value: Value;
  readonly onChange: (next: ReadonlyArray<Value>) => void;
  readonly children: React.ReactNode;
}) {
  const checked = props.selected.some((entry) => sameValue(entry, props.value));
  return (
    <MenuCheckboxItem
      checked={checked}
      onCheckedChange={() =>
        props.onChange(
          checked
            ? props.selected.filter((entry) => !sameValue(entry, props.value))
            : [...props.selected, props.value],
        )
      }
    >
      {props.children}
    </MenuCheckboxItem>
  );
}

export function YunooIssueFilterBar(props: {
  readonly filters: YunooIssueFilters;
  readonly onChange: (filters: YunooIssueFilters) => void;
  readonly bots: ReadonlyArray<Bot>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly title: string }>;
  /** Every label in use, as the labels to pick from. */
  readonly labels: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const names = useYunooIssueLabels();
  const { filters, bots } = props;
  const set = <Facet extends YunooIssueFacet>(facet: Facet, next: YunooIssueFilters[Facet]) =>
    props.onChange({ ...filters, [facet]: next });

  const actorName = (actor: YunooIssueActor | YunooIssueAssigneeFilter) =>
    actor.type === "owner"
      ? gt`Me`
      : actor.type === "bots"
        ? gt`All bots`
        : (bots.find((bot) => bot.id === actor.botId)?.name ?? actor.botId);
  const chip = (facet: YunooIssueFacet, name: string, values: ReadonlyArray<string>) => ({
    facet,
    name,
    values,
  });
  const chips = [
    chip(
      "status",
      gt`Status`,
      filters.status.map((value) => names.status[value]),
    ),
    chip(
      "priority",
      gt`Priority`,
      filters.priority.map((value) => names.priority[value]),
    ),
    chip("assignee", gt`Assignee`, filters.assignee.map(actorName)),
    chip("createdBy", gt`Created by`, filters.createdBy.map(actorName)),
    chip("labels", gt`Labels (any of)`, filters.labels),
    chip(
      "projectIds",
      gt`Project`,
      filters.projectIds.map(
        (id) => props.projects.find((project) => project.id === id)?.title ?? id,
      ),
    ),
  ].filter((entry) => entry.values.length > 0);

  const actorItems = (facet: "assignee" | "createdBy") => {
    const selected: ReadonlyArray<YunooIssueAssigneeFilter> = filters[facet];
    const onChange = (next: ReadonlyArray<YunooIssueAssigneeFilter>) =>
      facet === "assignee"
        ? set("assignee", next)
        : set(
            "createdBy",
            next.filter((entry): entry is YunooIssueActor => entry.type !== "bots"),
          );
    return (
      <>
        <MenuGroup>
          <FacetItem selected={selected} value={{ type: "owner" }} onChange={onChange}>
            <T>Me</T>
          </FacetItem>
        </MenuGroup>
        <MenuGroup>
          <MenuGroupLabel>
            <T>Bots</T>
          </MenuGroupLabel>
          {facet === "assignee" ? (
            <FacetItem selected={selected} value={{ type: "bots" }} onChange={onChange}>
              <T>All bots</T>
            </FacetItem>
          ) : null}
          {bots.map((bot) => (
            <FacetItem
              key={bot.id}
              selected={selected}
              value={{ type: "bot", botId: bot.id }}
              onChange={onChange}
            >
              {bot.name}
            </FacetItem>
          ))}
        </MenuGroup>
      </>
    );
  };

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="yunoo-issue-filters">
      <Menu>
        <MenuTrigger render={<Button variant="outline" size="sm" />}>
          <ListFilterIcon aria-hidden />
          <T>Filter</T>
        </MenuTrigger>
        <MenuPopup align="start">
          <MenuSub>
            <MenuSubTrigger>
              <T>Status</T>
            </MenuSubTrigger>
            <MenuSubPopup>
              {YUNOO_ISSUE_STATUSES.map((status) => (
                <FacetItem
                  key={status}
                  selected={filters.status}
                  value={status}
                  onChange={(next) => set("status", next)}
                >
                  <YunooIssueStatusIcon status={status} />
                  {names.status[status]}
                </FacetItem>
              ))}
            </MenuSubPopup>
          </MenuSub>
          <MenuSub>
            <MenuSubTrigger>
              <T>Priority</T>
            </MenuSubTrigger>
            <MenuSubPopup>
              {YUNOO_ISSUE_PRIORITY_ORDER.map((priority) => (
                <FacetItem
                  key={priority}
                  selected={filters.priority}
                  value={priority}
                  onChange={(next) => set("priority", next)}
                >
                  <YunooIssuePriorityIcon priority={priority} />
                  {names.priority[priority]}
                </FacetItem>
              ))}
            </MenuSubPopup>
          </MenuSub>
          <MenuSub>
            <MenuSubTrigger>
              <T>Assignee</T>
            </MenuSubTrigger>
            <MenuSubPopup>{actorItems("assignee")}</MenuSubPopup>
          </MenuSub>
          <MenuSub>
            <MenuSubTrigger>
              <T>Created by</T>
            </MenuSubTrigger>
            <MenuSubPopup>{actorItems("createdBy")}</MenuSubPopup>
          </MenuSub>
          {props.labels.length === 0 ? null : (
            <MenuSub>
              <MenuSubTrigger>
                <T>Labels (any of)</T>
              </MenuSubTrigger>
              <MenuSubPopup className="max-h-80">
                {props.labels.map((label) => (
                  <FacetItem
                    key={label}
                    selected={filters.labels}
                    value={label}
                    onChange={(next) => set("labels", next)}
                  >
                    {label}
                  </FacetItem>
                ))}
              </MenuSubPopup>
            </MenuSub>
          )}
          {props.projects.length === 0 ? null : (
            <MenuSub>
              <MenuSubTrigger>
                <T>Project</T>
              </MenuSubTrigger>
              <MenuSubPopup className="max-h-80">
                {props.projects.map((project) => (
                  <FacetItem
                    key={project.id}
                    selected={filters.projectIds}
                    value={project.id}
                    onChange={(next) => set("projectIds", next)}
                  >
                    {project.title}
                  </FacetItem>
                ))}
              </MenuSubPopup>
            </MenuSub>
          )}
        </MenuPopup>
      </Menu>
      {chips.map((chip) => (
        <span
          key={chip.facet}
          data-testid="yunoo-issue-filter-chip"
          className="inline-flex h-7 max-w-80 items-center gap-1.5 rounded-full border bg-muted/40 ps-3 pe-1 text-xs"
        >
          <span className="text-muted-foreground">{chip.name}</span>
          <span className="truncate font-medium">{chip.values.join(", ")}</span>
          <button
            type="button"
            aria-label={gt`Remove the ${{ filter: chip.name }} filter`}
            className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => set(chip.facet, [])}
          >
            <XIcon aria-hidden className="size-3" />
          </button>
        </span>
      ))}
    </div>
  );
}
