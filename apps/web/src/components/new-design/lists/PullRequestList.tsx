import type { EnvironmentProject } from "@yunoo/client-runtime/state/models";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { threadPullRequestKeyOf } from "@yunoo/client-runtime/thread-pull-requests";
import type { EnvironmentId, PullRequestAction } from "@yunoo/contracts";
import { LayersIcon, SearchIcon, UserIcon } from "lucide-react";
import { useGT } from "gt-react";
import {
  memo,
  useDeferredValue,
  type ComponentProps,
  type ReactNode,
  type RefCallback,
} from "react";

import { contextMenuSourceOf } from "../../../contextMenuSource";
import { cn } from "../../../lib/utils";
import { getSourceControlPresentationForKind } from "../../../sourceControlPresentation";
import { StillBotAvatar } from "../../bots/BotAvatar";
import { PullRequestChangeBreakdownStat } from "../../pullRequest/PullRequestChangeBreakdownStat";
import { PullRequestChecksPopover } from "../../pullRequest/PullRequestChecksPopover";
import { PullRequestPrivateMark } from "../../pullRequest/PullRequestDetailLayout";
import {
  firstPaintGroups,
  MATCHED_ELSEWHERE_SCORE,
  type PullRequestListGroups,
} from "../../pullRequest/PullRequestListGroups";
import {
  pullRequestEntryKey,
  scorePullRequestMatch,
  type EnvironmentPullRequestEntry,
} from "../../pullRequest/pullRequestList.logic";
import {
  openOnHostLabel,
  showPullRequestLinkContextMenu,
} from "../../pullRequest/pullRequestLinkContextMenu";
import {
  PullRequestActorAvatar,
  PullRequestStateGlyph,
} from "../../pullRequest/pullRequestPresentation";
import type { PullRequestRowTarget } from "../../pullRequest/PullRequestRow";
import {
  PullRequestSpeedActions,
  PullRequestSpeedModeProvider,
  type PullRequestSpeedActionResult,
} from "../../pullRequest/PullRequestSpeedActions";
import { PullRequestStackPopover } from "../../pullRequest/PullRequestStackPopover";
import { pullRequestPanelReference } from "../../pullRequest/usePullRequestDetail";
import { RelativeTime } from "../../RelativeTime";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { PageListItem } from "../PageList";
import type { LinkedBot } from "./linkedBots";
import {
  LIST_ROW_CLASS,
  LIST_ROW_OPENER_CLASS,
  ListGroup,
  ListRowCell,
  RowHint,
  RowLabels,
} from "./ListRows";
import { ProjectPlaces } from "./ProjectPlaces";
import { pullRequestMissing, type PullRequestMissing } from "./pullRequestGroups";
import { countLabel, type ListCounts } from "./useHeldCounts";

function useMissingLabels(): Record<PullRequestMissing, string> {
  const gt = useGT();
  return {
    draft: gt({ context: "pull request state" })`Draft`,
    conflicts: gt({ context: "what a pull request still needs" })`Conflicts`,
    checksFailed: gt({ context: "what a pull request still needs" })`Checks failed`,
    checksRunning: gt({ context: "what a pull request still needs" })`Checks running`,
    changesRequested: gt`Changes requested`,
    reviewNeeded: gt({ context: "what a pull request still needs" })`Review needed`,
    ready: gt({ context: "pull request that can be merged" })`Ready`,
  };
}

const Row = memo(function Row({
  entry,
  rowKey,
  linked,
  byCreation,
  showProvider,
  environmentLabel,
  matchedElsewhere,
  selected,
  statsRef,
  onSelect,
  onIntent,
  hostActions,
  onActed,
  closing,
  sweeping,
  onCloseSweepStart,
}: {
  readonly entry: EnvironmentPullRequestEntry;
  readonly rowKey: string;
  readonly linked: LinkedBot | undefined;
  readonly byCreation: boolean;
  readonly showProvider: boolean;
  readonly environmentLabel: string | undefined;
  readonly matchedElsewhere: boolean;
  readonly selected: boolean;
  readonly statsRef: RefCallback<HTMLDivElement>;
  readonly onSelect: (entry: PullRequestRowTarget) => void;
  readonly onIntent: (entry: PullRequestRowTarget | null) => void;
  readonly hostActions: ReadonlySet<PullRequestAction>;
  readonly onActed: (result: PullRequestSpeedActionResult) => void;
  readonly closing: boolean;
  readonly sweeping: boolean;
  readonly onCloseSweepStart: (entry: EnvironmentPullRequestEntry, event: PointerEvent) => void;
}) {
  const gt = useGT();
  const missingLabels = useMissingLabels();
  const { providerName, terminology } = getSourceControlPresentationForKind(entry.provider);
  const missing = pullRequestMissing(entry);
  const reference = {
    projectId: entry.projectId,
    host: entry.host,
    repository: entry.repository,
    number: entry.number,
  };
  const login = entry.author?.login;
  // What the row has no room for, on its number: two repositories can share one.
  const about = [
    `${entry.repository}#${entry.number}`,
    login === undefined ? null : `@${login}`,
    showProvider ? providerName : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  return (
    <li>
      <div
        ref={statsRef}
        data-pull-request-stats-key={rowKey}
        data-pull-request-key={rowKey}
        aria-current={selected ? "true" : undefined}
        className={LIST_ROW_CLASS}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void showPullRequestLinkContextMenu({
            url: entry.url,
            openLabel: openOnHostLabel(sourceControlClients.get(entry.provider)),
            position: { x: event.clientX, y: event.clientY },
            source: contextMenuSourceOf(event),
          });
        }}
      >
        <PullRequestStateGlyph state={entry.state} isDraft={entry.isDraft} />
        <SharedTooltipTrigger
          render={<ListRowCell className="relative z-10 w-11 truncate text-nd-text-faint" />}
          label={about}
        >
          {entry.number}
        </SharedTooltipTrigger>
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
        {matchedElsewhere ? (
          <SharedTooltipTrigger
            render={<span className="relative z-10 flex shrink-0 text-nd-text-muted" />}
            label={gt`Matched in the description`}
          >
            <SearchIcon role="img" aria-label={gt`Matched in the description`} className="size-3" />
          </SharedTooltipTrigger>
        ) : null}
        {entry.visibility === "private" ? (
          <PullRequestPrivateMark className="size-3 text-nd-text-muted" />
        ) : null}
        {entry.stack ? (
          <span className="relative z-10 flex shrink-0 text-2xs">
            <PullRequestStackPopover
              environmentId={entry.environmentId}
              reference={reference}
              membership={entry.stack}
              onSelect={(target) =>
                onSelect({ ...target, host: entry.host, environmentId: entry.environmentId })
              }
            />
          </span>
        ) : null}
        {environmentLabel === undefined ? null : (
          <ListRowCell className="max-w-28 truncate max-lg:hidden">{environmentLabel}</ListRowCell>
        )}
        <ListRowCell className="flex w-30 items-center gap-1.5 max-md:hidden">
          <span className="truncate">{missing === null ? "" : missingLabels[missing]}</span>
          {entry.checksState === undefined ? null : (
            // The label says it already: the mark opens the checks one by one.
            <span className="relative z-10 flex opacity-0 focus-within:opacity-100 group-hover/nd-row:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
              <PullRequestChecksPopover
                checksState={entry.checksState}
                environmentId={entry.environmentId}
                reference={{
                  ...pullRequestPanelReference({ ...entry, host: entry.host.toLowerCase() }),
                  allowStale: false,
                }}
              />
            </span>
          )}
        </ListRowCell>
        <span className="relative z-10 flex w-21 shrink-0 justify-end text-xs max-md:hidden">
          <PullRequestChangeBreakdownStat
            environmentId={entry.environmentId}
            reference={reference}
            additions={entry.additions}
            deletions={entry.deletions}
            className="font-mono"
          />
        </span>
        <span className="flex w-7 shrink-0 justify-center">
          {linked === undefined ? (
            <RowHint label={login ?? "ghost"}>
              <PullRequestActorAvatar actor={entry.author} className="size-5" />
            </RowHint>
          ) : (
            <RowHint label={linked.bot.name}>
              <StillBotAvatar environmentId={linked.environmentId} bot={linked.bot} size={22} />
            </RowHint>
          )}
        </span>
        <ListRowCell className="w-13 truncate text-end text-nd-text-faint">
          <RelativeTime timestamp={byCreation ? entry.createdAt : entry.updatedAt} />
        </ListRowCell>
        {hostActions.size > 0 ? (
          <span className="relative z-10 -ms-3 shrink-0 *:ps-3 *:pr-0">
            <PullRequestSpeedActions
              entry={entry}
              hostActions={hostActions}
              terminology={terminology}
              onActed={onActed}
              closing={closing}
              sweeping={sweeping}
              onCloseSweepStart={onCloseSweepStart}
            />
          </span>
        ) : null}
      </div>
    </li>
  );
});

/** The pull requests the page's filters leave in, what waits for the person first. */
export function PullRequestList({
  groups,
  linkedBots,
  byCreation,
  more,
  environmentLabels,
  query,
  selected,
  showProvider,
  statsRef,
  onSelect,
  onIntent,
  hostActionsOf,
  onActed,
  closingKeys,
  sweepingKeys,
  onCloseSweepStart,
}: ComponentProps<typeof PullRequestListGroups> & {
  readonly linkedBots: ReadonlyMap<string, LinkedBot>;
  readonly byCreation: boolean;
  /** The host holds more pull requests than were loaded. */
  readonly more: boolean;
}) {
  const gt = useGT();
  // As in the current list: a first screenful paints before the other rows mount.
  const shownGroups = useDeferredValue(groups, firstPaintGroups(groups));
  const counts = new Map(groups.map((group) => [group.key, group.entries.length]));
  const titles: Readonly<Record<string, string>> = {
    waiting: gt`Waiting on you`,
    inProgress: gt`In Progress`,
    merged: gt({ context: "pull requests that were merged" })`Merged`,
    closed: gt({ context: "pull requests closed without a merge" })`Closed`,
  };
  return (
    <PullRequestSpeedModeProvider>
      <div className={cn(sweepingKeys.size > 0 && "**:pointer-events-none")}>
        {shownGroups.map((group) => (
          <ListGroup
            key={group.key}
            title={titles[group.key] ?? group.label}
            count={counts.get(group.key) ?? group.entries.length}
            more={more}
          >
            {group.entries.map((entry) => {
              const key = pullRequestEntryKey(entry);
              return (
                <Row
                  key={key}
                  rowKey={key}
                  entry={entry}
                  linked={linkedBots.get(threadPullRequestKeyOf(entry))}
                  byCreation={byCreation}
                  showProvider={showProvider}
                  environmentLabel={environmentLabels?.get(entry.environmentId)}
                  matchedElsewhere={
                    query.length > 0 &&
                    scorePullRequestMatch(entry, query) <= MATCHED_ELSEWHERE_SCORE
                  }
                  selected={
                    selected?.environmentId === entry.environmentId &&
                    selected.repository === entry.repository &&
                    selected.host?.toLowerCase() === entry.host.toLowerCase() &&
                    selected.number === entry.number
                  }
                  statsRef={statsRef}
                  onSelect={onSelect}
                  onIntent={onIntent}
                  hostActions={hostActionsOf(entry)}
                  onActed={onActed}
                  closing={closingKeys.has(key)}
                  sweeping={sweepingKeys.has(key)}
                  onCloseSweepStart={onCloseSweepStart}
                />
              );
            })}
          </ListGroup>
        ))}
      </div>
    </PullRequestSpeedModeProvider>
  );
}

export const ALL_PULL_REQUESTS = "all";
export const PULL_REQUESTS_TO_REVIEW = "reviewing";

/** `projectOf` names the place of a row: one repository is one place, whatever project read it. */
export function countPullRequests(
  entries: ReadonlyArray<EnvironmentPullRequestEntry>,
  projectOf: (entry: {
    readonly projectId: string;
    readonly environmentId: EnvironmentId;
  }) => string,
  more: boolean,
): ListCounts {
  const places: Record<string, number> = {
    [ALL_PULL_REQUESTS]: entries.length,
    [PULL_REQUESTS_TO_REVIEW]: entries.filter((entry) => entry.viewerReviewRequested).length,
  };
  for (const entry of entries) {
    const key = projectOf(entry);
    places[key] = (places[key] ?? 0) + 1;
  }
  return { places, more };
}

/** Beside the list: all of it, what waits for the person's review, or one project. */
export function PullRequestPlaces({
  projects,
  counts,
  place,
  onPlace,
}: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly counts: ListCounts | null;
  readonly place: string | null;
  readonly onPlace: (place: string) => void;
}) {
  const gt = useGT();
  const item = (key: string, mark: ReactNode, name: string) => (
    <PageListItem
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
      {item(
        ALL_PULL_REQUESTS,
        <LayersIcon aria-hidden />,
        gt({ context: "pull request filter" })`All`,
      )}
      {item(PULL_REQUESTS_TO_REVIEW, <UserIcon aria-hidden />, gt`To review by you`)}
      <ProjectPlaces projects={projects} counts={counts} place={place} onPlace={onPlace} />
    </>
  );
}
