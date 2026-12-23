import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import type { AutomationSummary, EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import {
  ClockIcon,
  CodeIcon,
  InboxIcon,
  ListFilterIcon,
  PlayIcon,
  TriangleAlertIcon,
  UserCheckIcon,
  WorkflowIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { useAutomations } from "~/state/automations";
import { useEnvironments } from "~/state/environments";
import { formatDayAwareTimestamp, formatUpcomingTimestamp } from "~/timestampFormat";
import { CatalogHeader, CatalogPage, CatalogRow, CatalogSection } from "../catalog/Catalog";
import { IssueGlyph } from "../issue/issuePresentation";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { WorkspaceBreadcrumbItem, WorkspaceBreadcrumbText } from "../WorkspaceBreadcrumb";

export interface AutomationsSearch {
  readonly q?: string | undefined;
}

type Show = "all" | "active" | "paused";

const isPaused = (automation: AutomationSummary) =>
  !automation.enabled && automation.publishedVersion !== null;

/** What starts it, as the icon on the left of its row. */
function TriggerIcon(props: { readonly trigger: string | null | undefined }) {
  const Icon =
    props.trigger === "time" || props.trigger === "interval"
      ? ClockIcon
      : props.trigger === "manual"
        ? PlayIcon
        : props.trigger === "issueOpened" || props.trigger === "issueChanged"
          ? IssueGlyph.issue
          : props.trigger === "pullRequestOpened"
            ? PullRequestGlyph.pullRequest
            : WorkflowIcon;
  return (
    <span
      aria-hidden
      className="flex size-9 items-center justify-center rounded-lg border text-muted-foreground [&_svg]:size-4.5"
    >
      <Icon />
    </span>
  );
}

/** What its steps use, once each: the inbox, an approval, issues, pull requests, code. */
function StepApps(props: { readonly steps: ReadonlyArray<string> }) {
  const gt = useGT();
  const apps: ReadonlyArray<readonly [string, string, ReactNode]> = [
    ["issue", gt`Issues`, <IssueGlyph.issue key="issue" />],
    ["pullRequest", gt`Pull requests`, <PullRequestGlyph.pullRequest key="pullRequest" />],
    ["workflow", gt`Code`, <CodeIcon key="workflow" />],
    ["approval", gt`Your approval`, <UserCheckIcon key="approval" />],
    ["notify", gt`Inbox`, <InboxIcon key="notify" />],
  ];
  const used = apps.filter(([type]) => props.steps.includes(type));
  return (
    <span className="flex w-[116px] shrink-0 items-center justify-end gap-2">
      {used.length === 0 ? null : (
        <span
          role="img"
          aria-label={gt`Uses: ${{ apps: used.map(([, label]) => label).join(", ") }}`}
          className="flex items-center gap-2"
        >
          {used.map(([type, , icon]) => (
            <span
              key={type}
              className="flex size-6 items-center justify-center rounded-md border text-muted-foreground [&_svg]:size-3.5"
            >
              {icon}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

/** Its state in words, so it reads without its colour; a button instead when it waits on you. */
function AutomationState(props: {
  readonly automation: AutomationSummary;
  readonly waiting: boolean;
  readonly onReply: () => void;
  readonly onReconnect: () => void;
}) {
  const { automation } = props;
  if (props.waiting) {
    return (
      <Button variant="outline" size="sm" onClick={props.onReply}>
        <T>Reply</T>
      </Button>
    );
  }
  if (automation.problem === "disconnected") {
    return (
      <Button variant="outline" size="sm" onClick={props.onReconnect}>
        <T>Reconnect</T>
      </Button>
    );
  }
  if (automation.publishedVersion === null) {
    return (
      <span className="text-sm text-muted-foreground">
        <T>Draft</T>
      </span>
    );
  }
  return automation.enabled ? (
    <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <span aria-hidden className="size-1.5 rounded-full bg-success" />
      <T>Active</T>
    </span>
  ) : (
    <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <span aria-hidden className="size-1.5 rounded-full border border-muted-foreground" />
      <T>Paused</T>
    </span>
  );
}

/** The one line under its name: what it waits on, how its last run went, or when it runs next. */
function useAutomationLine() {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const warning = (text: string) => (
    <span className="flex min-w-0 items-center gap-1.5 text-warning-foreground">
      <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{text}</span>
    </span>
  );
  return (automation: AutomationSummary, question: string | undefined): ReactNode => {
    if (question !== undefined) return gt`Waits for your approval: ${{ question }}`;
    switch (automation.problem) {
      case undefined:
        break;
      case "disconnected":
        return warning(gt`Cannot see what it watches: its account is disconnected`);
      case "unavailable":
        return warning(gt`Cannot see what it watches for now: the service is not answering`);
      case "waiting":
        return warning(gt`Cannot see what it watches for now: the service asks to wait`);
      case "missingState":
        return warning(gt`The state it watches no longer exists`);
      case "missingLabel":
        return warning(gt`The label it watches no longer exists`);
      default:
        return warning(gt`Cannot see what it watches`);
    }
    if (automation.watching === false) {
      return warning(
        gt`Not watching yet: it could not read its project. It tries again every minute.`,
      );
    }
    if (isPaused(automation)) {
      const pausedAt = automation.pausedAt ?? null;
      return pausedAt === null
        ? gt`Paused`
        : gt`Paused since ${{ when: formatDayAwareTimestamp(pausedAt, timestampFormat) }}`;
    }
    const run = automation.lastRun ?? null;
    if (run !== null) {
      const when = formatDayAwareTimestamp(run.startedAt, timestampFormat);
      switch (run.status) {
        case "running":
        case "waiting":
        case "paused":
          return gt`Running since ${{ when }}`;
        case "completed":
          return gt`${{ when }}: finished`;
        case "cancelled":
          return gt`${{ when }}: stopped before the end`;
        case "stopped":
          return warning(
            run.detail === null
              ? gt`${{ when }}: stopped on an error`
              : gt`${{ when }}: stopped: ${{ detail: run.detail }}`,
          );
      }
    }
    if (automation.publishedVersion === null) return gt`Not published yet`;
    const nextRunAt = automation.nextRunAt ?? null;
    if (automation.enabled && nextRunAt !== null) {
      return gt`Next time ${{ when: formatUpcomingTimestamp(nextRunAt, timestampFormat) }}`;
    }
    return gt`Has not run yet`;
  };
}

/** The machines to show, offered once more than one runs automations. */
function MachineFilter(props: {
  readonly environments: ReadonlyArray<{ readonly id: EnvironmentId; readonly label: string }>;
  readonly shown: ReadonlyArray<EnvironmentId>;
  readonly onChange: (shown: ReadonlyArray<EnvironmentId>) => void;
}) {
  const gt = useGT();
  if (props.environments.length < 2) return null;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant={props.shown.length > 0 ? "secondary" : "ghost"}
            size="icon-lg"
            aria-label={gt`Filters`}
          />
        }
      >
        <ListFilterIcon />
      </PopoverTrigger>
      <PopoverPopup align="end" aria-label={gt`Filters`}>
        <div className="w-56">
          <div className="mb-1 text-xs font-medium text-muted-foreground">
            <T>Machine</T>
          </div>
          {props.environments.map((environment) => (
            <label
              key={environment.id}
              className="flex cursor-pointer items-center gap-2.5 py-1.5 text-sm"
            >
              <Checkbox
                checked={props.shown.includes(environment.id)}
                onCheckedChange={(checked) =>
                  props.onChange(
                    checked
                      ? [...props.shown, environment.id]
                      : props.shown.filter((id) => id !== environment.id),
                  )
                }
              />
              {environment.label}
            </label>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function AutomationsBreadcrumb() {
  return (
    <WorkspaceBreadcrumbItem current className="gap-1.5">
      <WorkflowIcon aria-hidden className="size-4 shrink-0" />
      <WorkspaceBreadcrumbText>
        <T>Automations</T>
      </WorkspaceBreadcrumbText>
    </WorkspaceBreadcrumbItem>
  );
}

export function AutomationsPage(props: { readonly search: AutomationsSearch }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { entries, environments, loaded, waiting } = useAutomations();
  const { environments: known } = useEnvironments();
  const line = useAutomationLine();
  const [show, setShow] = useState<Show>("all");
  const [machines, setMachines] = useState<ReadonlyArray<EnvironmentId>>([]);
  const query = props.search.q ?? "";
  const labelOf = (id: EnvironmentId) =>
    known.find((environment) => environment.environmentId === id)?.label ?? id;
  const words = query.trim().toLocaleLowerCase();
  const shown = entries.filter(
    ({ environmentId, automation }) =>
      (machines.length === 0 || machines.includes(environmentId)) &&
      (show === "all" || (show === "active" ? automation.enabled : isPaused(automation))) &&
      automation.name.toLocaleLowerCase().includes(words),
  );
  const keyOf = ({ environmentId, automation }: EnvironmentAutomation) =>
    `${environmentId}/${automation.id}`;

  let body: ReactNode;
  if (environments.length === 0) {
    body = (
      <p className="px-2 text-sm text-muted-foreground">
        <T>Automations are off. Turn them on in Settings, under Labs.</T>
      </p>
    );
  } else if (!loaded && entries.length === 0) {
    body = (
      <p className="px-2 text-sm text-muted-foreground">
        <T>Reading the automations…</T>
      </p>
    );
  } else if (shown.length === 0) {
    body = (
      <p className="px-2 text-sm text-muted-foreground">
        {entries.length === 0 ? <T>No automation yet.</T> : <T>No automation matches.</T>}
      </p>
    );
  } else {
    body = (
      <CatalogSection title={<T>Your automations</T>} count={shown.length}>
        <ul className="[&>li:last-child>div]:border-b-0">
          {shown.map((entry) => {
            const { environmentId, automation } = entry;
            const question = waiting.get(keyOf(entry));
            return (
              <CatalogRow
                key={keyOf(entry)}
                icon={<TriggerIcon trigger={automation.trigger} />}
                name={automation.name}
                note={
                  [
                    automation.publishedVersion === null ? gt`draft` : null,
                    environments.length > 1 ? labelOf(environmentId) : null,
                  ]
                    .filter((part) => part !== null)
                    .join(" · ") || undefined
                }
                description={line(automation, question)}
                trailing={
                  <span className="flex items-center gap-8">
                    <StepApps steps={automation.steps ?? []} />
                    <span className="flex w-24 justify-end">
                      <AutomationState
                        automation={automation}
                        waiting={question !== undefined}
                        onReply={() => void navigate({ to: "/inbox" })}
                        onReconnect={() => void navigate({ to: "/settings/source-control" })}
                      />
                    </span>
                  </span>
                }
              />
            );
          })}
        </ul>
      </CatalogSection>
    );
  }

  return (
    <CatalogPage
      area="automations"
      breadcrumbLabel={gt`Automations breadcrumb`}
      breadcrumb={<AutomationsBreadcrumb />}
    >
      <CatalogHeader
        title={<T>Automations</T>}
        description={<T>What starts by itself, with or without your bots.</T>}
        search={query}
        onSearchChange={(q) =>
          void navigate({ to: "/automations", search: q === "" ? {} : { q }, replace: true })
        }
        searchPlaceholder={gt`Search an automation`}
        tabs={{
          label: gt`Automations to show`,
          value: show,
          options: [
            { value: "all", label: gt({ context: "every automation" })`All` },
            { value: "active", label: gt({ context: "automations that are on" })`Active` },
            { value: "paused", label: gt({ context: "automations that are paused" })`Paused` },
          ],
          onChange: setShow,
        }}
        controls={
          <MachineFilter
            environments={environments.map((id) => ({ id, label: labelOf(id) }))}
            shown={machines}
            onChange={setMachines}
          />
        }
      />
      {body}
    </CatalogPage>
  );
}
