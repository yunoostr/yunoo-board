import type { EnvironmentIssueEntry } from "@yunoo/client-runtime/issue-list";
import { issueEntryKey } from "@yunoo/client-runtime/state/issues";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/models";
import { safePullRequestUrl, type EnvironmentYunooIssue } from "@yunoo/client-runtime/yunoo-issues";
import { threadIssueKeyOf, type Bot, type EnvironmentId } from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { LayersIcon, UserIcon } from "~/icons";
import { useGT } from "gt-react";
import { memo, type ReactNode } from "react";

import { BotEnvironmentBadge } from "../../bots/BotEnvironment";
import { StillBotAvatar } from "../../bots/BotAvatar";
import type { IssueRowTarget } from "../../issue/useIssueIntentPrefetch";
import { issueTrackerPresentation } from "../../issue/issuePresentation";
import { yunooIssueSearch } from "../../issue/issuesSearch.logic";
import { ProjectFavicon } from "../../ProjectFavicon";
import { PullRequestGlyph } from "../../pullRequest/pullRequestIcons";
import { pullRequestProjectKey } from "../../pullRequest/PullRequestListFilters";
import { PullRequestActorAvatar } from "../../pullRequest/pullRequestPresentation";
import { YunooIssueAssigneeMenu } from "../../yunooIssues/YunooIssueAssigneeMenu";
import { YunooIssuePriorityIcon, YunooIssueStatusIcon } from "../../yunooIssues/YunooIssueIcons";
import { botsOfEnvironment, environmentKey } from "../../yunooIssues/yunooIssues.logic";
import { useYunooIssueLabels } from "../../yunooIssues/useYunooIssueLabels";
import { PageListItem } from "../PageList";
import { groupByStatus, trackerIssueStatus } from "./issueGroups";
import type { LinkedBot } from "./linkedBots";
import {
  LIST_ROW_CLASS,
  LIST_ROW_OPENER_CLASS,
  ListGroup,
  ListRowCell,
  NobodyMark,
  RowAge,
  RowHint,
  RowLabels,
} from "./ListRows";
import { ProjectPlaces } from "./ProjectPlaces";
import { countLabel, type ListCounts } from "./useHeldCounts";

type IssueListItem =
  | { readonly kind: "tracker"; readonly row: EnvironmentIssueEntry }
  | { readonly kind: "yunoo"; readonly issue: EnvironmentYunooIssue };

const statusOf = (item: IssueListItem) =>
  item.kind === "yunoo" ? item.issue.status : trackerIssueStatus(item.row.state);

const projectKeyOf = (item: IssueListItem) =>
  item.kind === "yunoo"
    ? pullRequestProjectKey({ environmentId: item.issue.environmentId, id: item.issue.projectId })
    : pullRequestProjectKey({ environmentId: item.row.environmentId, id: item.row.projectId });

/** Whether a bot is on it: assigned to a Yunoo issue, or at work in a thread linked to a tracker's. */
export const issueHasBot = (item: IssueListItem, linked: ReadonlyMap<string, LinkedBot>) =>
  item.kind === "yunoo"
    ? item.issue.assignee?.type === "bot"
    : linked.has(threadIssueKeyOf(item.row));

function RowProject({ project }: { readonly project: EnvironmentProject | undefined }) {
  return (
    <ListRowCell className="flex w-28 min-w-0 items-center gap-2 @max-2xl:hidden">
      {project === undefined ? null : (
        <>
          <ProjectFavicon project={project} className="size-4.5 rounded-sm" />
          <span className="truncate">{project.title}</span>
        </>
      )}
    </ListRowCell>
  );
}

const YunooRow = memo(function YunooRow({
  issue,
  bots,
  project,
  byCreation,
  showEnvironment,
}: {
  readonly issue: EnvironmentYunooIssue;
  readonly bots: ReadonlyArray<Bot>;
  readonly project: EnvironmentProject | undefined;
  readonly byCreation: boolean;
  readonly showEnvironment: boolean;
}) {
  const gt = useGT();
  const labels = useYunooIssueLabels();
  const pullRequestUrl = safePullRequestUrl(issue.pullRequestUrl);
  return (
    <li data-testid="yunoo-issue-row" className={LIST_ROW_CLASS}>
      <ListRowCell className="w-11 truncate text-nd-text-faint">{issue.identifier}</ListRowCell>
      <RowHint label={labels.priority[issue.priority]} className="-mr-1">
        <YunooIssuePriorityIcon priority={issue.priority} className="text-nd-text-faint" />
      </RowHint>
      <RowHint label={labels.status[issue.status]}>
        <YunooIssueStatusIcon status={issue.status} />
      </RowHint>
      <Link
        to="/issues"
        from="/issues"
        // The list keeps its source, so going back finds it as it was.
        search={(search) => ({ ...yunooIssueSearch(search, issue), host: search.host })}
        className={LIST_ROW_OPENER_CLASS}
      >
        {issue.title}
      </Link>
      <RowLabels names={issue.labels} />
      {pullRequestUrl === null ? null : (
        <a
          href={pullRequestUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={gt`Open the pull request of ${{ identifier: issue.identifier }}`}
          className="relative z-10 shrink-0 text-nd-text-muted hover:text-nd-text"
        >
          <PullRequestGlyph.pullRequest aria-hidden className="size-3.5" />
        </a>
      )}
      {showEnvironment ? (
        <span className="relative z-10 shrink-0 max-md:hidden">
          <BotEnvironmentBadge environmentId={issue.environmentId} />
        </span>
      ) : null}
      <RowProject project={project} />
      {/* The menu's button draws its icons small and marks nobody with one: here a bot shows whole. */}
      <span className="relative z-10 flex w-7 shrink-0 justify-center [&_.border-dashed]:border-nd-text-faint [&_.lucide-user]:hidden [&_svg:not([class*='size-'])]:size-5!">
        <YunooIssueAssigneeMenu issue={issue} environmentId={issue.environmentId} bots={bots} />
      </span>
      <RowAge timestamp={byCreation ? issue.createdAt : issue.updatedAt} />
    </li>
  );
});

const TrackerRow = memo(function TrackerRow({
  entry,
  linked,
  project,
  byCreation,
  selected,
  environmentLabel,
  onSelect,
  onIntent,
}: {
  readonly entry: EnvironmentIssueEntry;
  readonly linked: LinkedBot | undefined;
  readonly project: EnvironmentProject | undefined;
  readonly byCreation: boolean;
  readonly selected: boolean;
  readonly environmentLabel: string | undefined;
  readonly onSelect: (entry: IssueRowTarget) => void;
  readonly onIntent: (entry: IssueRowTarget | null) => void;
}) {
  const gt = useGT();
  const tracker = issueTrackerPresentation(entry.tracker);
  const assignee = entry.assignees[0];
  const names = entry.assignees.map((actor) => actor.name ?? actor.login).join(", ");
  return (
    <li
      aria-current={selected ? "true" : undefined}
      // The browser anchors scrolling on the selected row; a write that moves it to the top would
      // drag the list there with it.
      className={`${LIST_ROW_CLASS} aria-current:[overflow-anchor:none]`}
    >
      <ListRowCell className="w-11 truncate text-nd-text-faint">{entry.displayKey}</ListRowCell>
      {/* The list of a tracker carries no priority: its mark says where the issue lives. */}
      <RowHint label={tracker.providerName} className="-mr-1 text-nd-text-faint">
        <tracker.Icon aria-hidden className="size-4 p-px" />
      </RowHint>
      <RowHint label={entry.state.name}>
        <YunooIssueStatusIcon status={trackerIssueStatus(entry.state)} />
      </RowHint>
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={() => onSelect(entry)}
        onPointerEnter={() => onIntent(entry)}
        onPointerLeave={(event) => {
          if (event.currentTarget !== document.activeElement) onIntent(null);
        }}
        onFocus={() => onIntent(entry)}
        onBlur={(event) => {
          if (!event.currentTarget.matches(":hover")) onIntent(null);
        }}
        className={LIST_ROW_OPENER_CLASS}
      >
        {entry.title}
      </button>
      <RowLabels names={entry.labels.map((label) => label.name)} />
      {environmentLabel === undefined ? null : (
        <ListRowCell className="max-w-28 truncate max-md:hidden">{environmentLabel}</ListRowCell>
      )}
      <RowProject project={project} />
      <span className="flex w-7 shrink-0 justify-center">
        {linked !== undefined ? (
          <RowHint label={linked.bot.name}>
            <StillBotAvatar environmentId={linked.environmentId} bot={linked.bot} size={22} />
          </RowHint>
        ) : assignee === undefined ? (
          <NobodyMark label={gt`Unassigned`} />
        ) : (
          <RowHint label={names}>
            <PullRequestActorAvatar actor={assignee} className="size-5" />
          </RowHint>
        )}
      </span>
      <RowAge timestamp={byCreation ? entry.createdAt : entry.updatedAt} />
    </li>
  );
});

/** Every issue the page's filters leave in, Yunoo's and the trackers' together, by status. */
export function IssueList({
  items,
  projects,
  bots,
  linkedBots,
  byCreation,
  more,
  selected,
  environmentLabels,
  onSelect,
  onIntent,
}: {
  readonly items: ReadonlyArray<IssueListItem>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly bots: ReadonlyArray<LinkedBot>;
  readonly linkedBots: ReadonlyMap<string, LinkedBot>;
  readonly byCreation: boolean;
  /** A tracker holds more issues than were loaded. */
  readonly more: boolean;
  readonly selected: EnvironmentIssueEntry | null;
  /** Set when the issues come from several servers, which the rows then name. */
  readonly environmentLabels: ReadonlyMap<EnvironmentId, string> | null;
  readonly onSelect: (entry: IssueRowTarget) => void;
  readonly onIntent: (entry: IssueRowTarget | null) => void;
}) {
  const labels = useYunooIssueLabels();
  const byKey = new Map(projects.map((project) => [pullRequestProjectKey(project), project]));
  const botsBy = new Map(
    [...new Set(bots.map((entry) => entry.environmentId))].map((environmentId) => [
      environmentId,
      botsOfEnvironment(bots, environmentId),
    ]),
  );
  return (
    <div className="@container">
      {groupByStatus(items, statusOf).map(({ status, rows }) => (
        <ListGroup
          key={status}
          mark={<YunooIssueStatusIcon status={status} />}
          title={labels.status[status]}
          count={rows.length}
          more={more}
        >
          {rows.map((item) =>
            item.kind === "yunoo" ? (
              <YunooRow
                key={`yunoo:${environmentKey(item.issue.environmentId, item.issue.id)}`}
                issue={item.issue}
                bots={botsBy.get(item.issue.environmentId) ?? NO_BOTS}
                project={byKey.get(projectKeyOf(item))}
                byCreation={byCreation}
                showEnvironment={environmentLabels !== null}
              />
            ) : (
              <TrackerRow
                key={`${item.row.environmentId}:${issueEntryKey(item.row)}`}
                entry={item.row}
                linked={linkedBots.get(threadIssueKeyOf(item.row))}
                project={byKey.get(projectKeyOf(item))}
                byCreation={byCreation}
                selected={item.row === selected}
                environmentLabel={environmentLabels?.get(item.row.environmentId)}
                onSelect={onSelect}
                onIntent={onIntent}
              />
            ),
          )}
        </ListGroup>
      ))}
    </div>
  );
}

const NO_BOTS: ReadonlyArray<Bot> = [];

export const ALL_PLACE = "all";
export const WITHOUT_BOT_PLACE = "withoutBot";

export function countIssues(
  items: ReadonlyArray<IssueListItem>,
  linked: ReadonlyMap<string, LinkedBot>,
  more: boolean,
): ListCounts {
  const places: Record<string, number> = {
    [ALL_PLACE]: items.length,
    [WITHOUT_BOT_PLACE]: items.filter((item) => !issueHasBot(item, linked)).length,
  };
  for (const item of items) {
    const key = projectKeyOf(item);
    places[key] = (places[key] ?? 0) + 1;
  }
  return { places, more };
}

/** Beside the list: all of it, what no bot has, or one project. */
export function IssuePlaces({
  projects,
  counts,
  place,
  onPlace,
}: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly counts: ListCounts | null;
  /** One of the places above, a project's key, or null when the list shows something else. */
  readonly place: string | null;
  readonly onPlace: (place: string) => void;
}) {
  const gt = useGT();
  const item = (key: string, mark: ReactNode, name: string) => (
    <PageListItem
      key={key}
      mark={mark}
      count={countLabel(counts, key)}
      selected={place === key}
      onSelect={() => onPlace(key)}
    >
      {name}
    </PageListItem>
  );
  return (
    <>
      {item(ALL_PLACE, <LayersIcon aria-hidden />, gt`All issues`)}
      {item(WITHOUT_BOT_PLACE, <UserIcon aria-hidden />, gt`Without a bot`)}
      <ProjectPlaces projects={projects} counts={counts} place={place} onPlace={onPlace} />
    </>
  );
}
