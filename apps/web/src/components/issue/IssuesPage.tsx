import { useAtom, useAtomValue } from "@effect/atom-react";
import {
  applyIssueContinuations,
  groupIssues,
  holdIssuePages,
  issueCursorsForHost,
  issueMoreFailureForHost,
  issueFilterScopes,
  issueTrackerKey,
  createIssuePageRereader,
  type HeldIssuePage,
} from "@yunoo/client-runtime/issue-list";
import { issueTrackerDetailText } from "@yunoo/client-runtime/state/issue-trackers";
import { issueEntryKey } from "@yunoo/client-runtime/state/issues";
import { spaceKey, spaceRefOf } from "@yunoo/client-runtime/state/open-space";
import type {
  EnvironmentId,
  IssueInvolvement,
  IssueListCursors,
  IssueListInput,
  IssueListSort,
  IssueListState,
  IssueTrackerKind,
  IssueTrackerSummary,
  ProjectId,
} from "@yunoo/contracts";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  ArrowDownUpIcon,
  AtSignIcon,
  CalendarArrowDownIcon,
  CircleCheckIcon,
  ClockIcon,
  LayersIcon,
  PenLineIcon,
  Plug2Icon,
  PlusIcon,
  UserCheckIcon,
  UsersIcon,
} from "lucide-react";
import { Atom } from "effect/reactivity";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

import { RefreshIcon } from "~/components/ui/refresh-icon";
import { IssueDetailPanel } from "~/components/issue/IssueDetailPanel";
import { IssueRow, type IssueRowTarget } from "~/components/issue/IssueRow";
import {
  issuePanelReference,
  useIssueIntentPrefetch,
} from "~/components/issue/useIssueIntentPrefetch";
import {
  LINEAR_SOURCE,
  YUNOO_SOURCE,
  issueListPreferences,
  writeIssueListPreferences,
  type IssueListPreferences,
} from "~/components/issue/issueListPreferences";
import {
  IssueGlyph,
  YunooSourceIcon,
  issueTrackerPresentation,
} from "~/components/issue/issuePresentation";
import { PullRequestDetailPanel } from "~/components/pullRequest/PullRequestDetailPanel";
import { PullRequestMarkdownPanelContext } from "~/components/pullRequest/PullRequestMarkdown";
import { PullRequestListGhost } from "~/components/pullRequest/PullRequestGhosts";
import {
  PullRequestFilterOptionIcon,
  PullRequestFilterRadioSubmenu,
  pullRequestProjectKey,
  PullRequestSearchInput,
  type PullRequestFilterOption,
} from "~/components/pullRequest/PullRequestListFilters";
import { cn } from "~/lib/utils";
import { m, type MessageResolver, type Unresolved } from "~/i18n/messages";
import {
  FRAME_PANEL_CLASS,
  FrameList,
  FrameTools,
  FrameTopRow,
  useAppFrame,
} from "../new-design/appFrameSlots";
import {
  ALL_PLACE,
  countIssues,
  issueHasBot,
  IssueList,
  IssuePlaces,
  WITHOUT_BOT_PLACE,
} from "../new-design/lists/IssueList";
import { useLinkedBots } from "../new-design/lists/linkedBots";
import { ListNotices } from "../new-design/lists/ListRows";
import { FilterIcon, ListSearch, ListTool } from "../new-design/lists/ListTools";
import { useHeldCounts } from "../new-design/lists/useHeldCounts";
import { PageButton } from "../new-design/PageButton";
import { useOnlyHereText } from "../new-design/spaces/EmptySpace";
import { RowTab, TabRow } from "../new-design/TabRow";
import { BackToIssues, CloseTicket, TicketTab } from "../new-design/ticket/TicketTopRow";
import { YunooTicket } from "../new-design/ticket/YunooTicket";
import { resolveFilterOptions } from "../pullRequest/pullRequestListOptions";
import { IssueFiltersMenu } from "./IssueListFilterPickers";
import { issueFilterProjects, issueListTargets, issueProjectKeys } from "./issuesSearch.logic";
import { useInboxShortcut } from "../inbox/useInboxShortcut";
import { YunooIssueRow } from "../yunooIssues/YunooIssueRow";
import { YunooIssueMissing, YunooIssuesView } from "../yunooIssues/YunooIssuesView";
import { LinearIssuesView } from "../linearIssues/LinearIssuesView";
import { YunooNewIssue, useYunooIssueProjects } from "../yunooIssues/YunooNewIssue";
import { issuesForListFilters } from "@yunoo/client-runtime/yunoo-issues";
import {
  botsOfEnvironment,
  environmentKey,
  findEnvironmentIssue,
  hasSeveralIssueEnvironments,
} from "../yunooIssues/yunooIssues.logic";
import { useDisconnectedEnvironments, useEnvironmentBots } from "~/state/bots";
import { ISSUE_SAVED_VIEWS } from "./issueSavedViews";
import { SavedViewsMenu } from "~/components/SavedViewsMenu";
import { PullRequestCompactFilterMenu } from "../pullRequest/PullRequestCompactFilterMenu";
import { PullRequestsUnavailableState } from "~/components/pullRequest/PullRequestsUnavailableState";
import { RightPanelTabs, type RightPanelTabsHandle } from "~/components/RightPanelTabs";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { PanelLayoutControls } from "~/components/chat/PanelLayoutControls";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { SidebarInset } from "~/components/ui/sidebar";
import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { isElectron } from "~/env";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import { isRightPanelShortcutBlockedByContextMenu } from "~/shortcuts/rightPanelShortcuts";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { usePanelAnimationSettings, usePanelPresence } from "~/panelAnimations";
import {
  ISSUES_PANEL_REF,
  selectActiveRightPanelSurface,
  selectSelectedRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
  type PullRequestSurface,
  type RightPanelSurface,
} from "~/rightPanelStore";
import { useAtomCommand } from "~/state/use-atom-command";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { useProjects } from "~/state/entities";
import { useIsProjectInSpace, useSpaceView } from "~/state/spaces";
import { useEnvironments, useIssuesSupported } from "~/state/environments";
import { issueEnvironment, useIssueList } from "~/state/issues";
import { useEnvironmentYunooIssues } from "~/state/yunooIssues";
import { useDebouncedValue } from "~/state/queries";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "~/components/chat/composerFocusRedirect";

export interface IssuesSearch extends IssueListPreferences {
  readonly selectedEnvironmentId?: EnvironmentId | undefined;
  readonly selectedProjectId?: ProjectId | undefined;
  /** Part of the panel tab's identity, so a link reopens the tab a row press opened. */
  readonly selectedHost?: string | undefined;
  readonly tracker?: string | undefined;
  readonly scope?: string | undefined;
  readonly key?: string | undefined;
  /** The yunoo issue open beside the list, on the Yunoo source. */
  readonly yunooEnvironmentId?: EnvironmentId | undefined;
  readonly yunooIssueId?: string | undefined;
  /** The Linear issue open beside the list, on the Linear source. */
  readonly linearIssueId?: string | undefined;
}

const STATE_TABS = [
  { value: "open", label: msg({ context: "issue state" })`Open`, Icon: IssueGlyph.issue },
  { value: "closed", label: msg({ context: "issue state" })`Closed`, Icon: CircleCheckIcon },
  { value: "all", label: msg({ context: "issue filter" })`All`, Icon: LayersIcon },
] as const satisfies ReadonlyArray<Unresolved<PullRequestFilterOption<IssueListState>>>;

const INVOLVEMENT_TABS = [
  { value: "all", label: msg({ context: "issue filter" })`Everyone`, Icon: UsersIcon },
  { value: "assigned", label: msg("Assigned to me"), Icon: UserCheckIcon },
  { value: "authored", label: msg("Opened by me"), Icon: PenLineIcon },
  { value: "mentioned", label: msg("Mentioning me"), Icon: AtSignIcon },
] as const satisfies ReadonlyArray<Unresolved<PullRequestFilterOption<IssueInvolvement>>>;

const SORT_OPTIONS = [
  { value: "updated", label: msg("Recently updated"), Icon: ClockIcon },
  {
    value: "created",
    label: msg({ context: "sort order" })`Newest`,
    Icon: CalendarArrowDownIcon,
  },
] as const satisfies ReadonlyArray<Unresolved<PullRequestFilterOption<IssueListSort>>>;

const PAGE_SIZE = 50;
const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_RECORD = {} as const;
const EMPTY_MAP = new Map<string, string>();

function getShortcutContext() {
  return {
    terminalFocus: isTerminalFocused(),
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    modelPickerOpen: false,
    isWeb: !isElectron,
    isDesktop: isElectron,
  };
}

function hostOptionsFor(
  trackers: ReadonlyArray<IssueTrackerSummary>,
  chosen: string | undefined,
  resolve: MessageResolver,
) {
  const hosts = new Map<string, IssueTrackerSummary>();
  const ordered = [...trackers].sort((a, b) =>
    issueTrackerKey(a).localeCompare(issueTrackerKey(b)),
  );
  for (const tracker of ordered) {
    const existing = hosts.get(tracker.host);
    if (existing === undefined || (!existing.configured && tracker.configured))
      hosts.set(tracker.host, tracker);
  }
  return [
    { value: "", label: resolve(msg({ context: "issue filter" })`All`), Icon: Plug2Icon },
    { value: YUNOO_SOURCE, label: resolve(msg("Yunoo")), Icon: YunooSourceIcon },
    {
      value: LINEAR_SOURCE,
      // The whole workspace, apart from the trackers below that filter the projects' mixed list.
      label: resolve(msg("Linear workspace")),
      Icon: issueTrackerPresentation("linear").Icon,
    },
    // A remembered host no project is on any more stays listed, so the filter can be taken off.
    ...(chosen !== undefined && chosen !== YUNOO_SOURCE && !hosts.has(chosen)
      ? [{ value: chosen, label: chosen, Icon: Plug2Icon }]
      : []),
    ...[...hosts.values()].map((tracker) => ({
      value: tracker.host,
      label:
        hosts.size > 1 && issueTrackerPresentation(tracker.tracker).providerName === tracker.host
          ? tracker.host
          : `${issueTrackerPresentation(tracker.tracker).providerName} (${tracker.host})`,
      Icon: issueTrackerPresentation(tracker.tracker).Icon,
      ...(tracker.configured
        ? {}
        : {
            unavailable:
              tracker.detail === null
                ? resolve(msg("Unavailable"))
                : issueTrackerDetailText(tracker.detail, resolve),
          }),
    })),
  ];
}

export function IssuesPage() {
  const gt = useGT();
  const framed = useAppFrame() !== null;
  const resolve = useMessages();
  const navigate = useNavigate({ from: "/issues" });
  const search = useSearch({ from: "/_chat/issues" });
  const { environments } = useEnvironments();
  const projects = useProjects();
  const issuesSupported = useIssuesSupported();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  // Before the lists made below: React Compiler memoizes nothing that a hook call splits.
  const isInSpace = useIsProjectInSpace();

  const capableEnvironments = environments.filter(
    (environment) => environment.serverConfig?.environment.capabilities.issues === true,
  );
  const environmentLabels = new Map(environments.map((e) => [e.environmentId, e.label] as const));
  const everyProject = issueFilterProjects(
    projects.filter((project) =>
      capableEnvironments.some((e) => e.environmentId === project.environmentId),
    ),
    environmentLabels,
  );
  // The page is about the projects the open space uses. What it hides besides is chosen here.
  const { open: openSpace } = useSpaceView();
  const onlyHere = useOnlyHereText();
  const isHere = (project: (typeof everyProject)[number]) =>
    isInSpace({ environmentId: project.environmentId, projectId: project.id });
  const filterProjects = everyProject.filter(isHere);
  const hidden = (search.hideProjects ?? []).filter(([environmentId, projectId]) =>
    isInSpace({ environmentId, projectId }),
  );
  const hiddenProjects = issueProjectKeys(hidden);
  const isLeftOut = (environmentId: EnvironmentId, projectId: ProjectId) =>
    hiddenProjects.has(pullRequestProjectKey({ environmentId, id: projectId })) ||
    !isInSpace({ environmentId, projectId });

  // The Yunoo source is read from the environments' own issue lists, not from a tracker. A link to
  // a tracker issue wins over it: the page then shows the list with the issue's panel.
  const trackerSelected = Boolean(
    search.tracker && search.scope && search.key && search.selectedProjectId,
  );
  const yunooOnly = search.host === YUNOO_SOURCE && !trackerSelected;
  const linearOnly = search.host === LINEAR_SOURCE && !trackerSelected;
  // The tracker the list is narrowed to: the Yunoo and Linear sources are not one.
  const trackerHost =
    search.host === YUNOO_SOURCE || search.host === LINEAR_SOURCE ? undefined : search.host;
  const yunooProjects = useYunooIssueProjects();
  const { issues: yunooIssues, loaded: yunooLoaded } = useEnvironmentYunooIssues();
  const { entries: botEntries } = useEnvironmentBots();
  const disconnectedYunoo = useDisconnectedEnvironments();
  const [creating, setCreating] = useState(false);
  const canCreate = yunooProjects.length > 0;
  const openCreate = () => {
    if (canCreate) setCreating(true);
  };
  useInboxShortcut("c", openCreate);
  const openYunooIssue =
    search.yunooEnvironmentId && search.yunooIssueId
      ? findEnvironmentIssue(yunooIssues, search.yunooEnvironmentId, search.yunooIssueId)
      : undefined;

  const debouncedQuery = useDebouncedValue(search.q ?? "", 300);
  const listInput: IssueListInput = {
    state: search.status,
    involvement: search.who,
    limit: PAGE_SIZE,
    ...(trackerHost ? { host: trackerHost } : {}),
    ...(debouncedQuery ? { query: debouncedQuery } : {}),
    ...(search.label?.length ? { labels: search.label } : {}),
    ...(search.assignee ? { assignee: search.assignee } : {}),
    ...(search.order ? { sort: search.order } : {}),
  };
  const everyProjectHidden =
    filterProjects.length > 0 &&
    filterProjects.every((project) => hiddenProjects.has(pullRequestProjectKey(project)));
  const targets =
    everyProjectHidden || yunooOnly || linearOnly
      ? []
      : issueListTargets(
          capableEnvironments.map((e) => e.environmentId),
          everyProject,
          [
            ...hidden,
            ...everyProject
              .filter((project) => !isHere(project))
              .map((project) => [project.environmentId, project.id] as const),
          ],
          listInput,
        );
  const list = useIssueList(targets);
  // Refreshing a list still loading would cancel it and start over, losing the scopes already read.
  useLiveRefresh(
    () => {
      if (!list.isPending) list.reload();
    },
    { key: JSON.stringify(targets) },
  );

  const [pagesAtom] = useState(() =>
    Atom.make<ReadonlyMap<EnvironmentId, HeldIssuePage>>(new Map()),
  );
  const [pages, setPages] = useAtom(pagesAtom);
  const listKey = JSON.stringify(targets);
  const held = holdIssuePages(list.answers, pages, listKey);
  const activeListKey = useRef<string | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- Tracks which listing is mounted when a continuation settles.
  useLayoutEffect(() => {
    activeListKey.current = listKey;
    return () => {
      activeListKey.current = null;
    };
  }, [listKey]);
  const loadPage = useAtomCommand(issueEnvironment.listPage, { reportFailure: false });
  const readPage = async (environmentId: EnvironmentId, cursors: IssueListCursors) => {
    const input = targets.find((target) => target.environmentId === environmentId)?.input;
    if (!input) return { failure: m(msg("The next page failed.")) };
    const result = await loadPage({ environmentId, input: { ...input, cursors } });
    if (result._tag !== "Failure") return result.value;
    const failure = squashAtomCommandFailure(result);
    return {
      failure: failure instanceof Error ? failure.message : m(msg("The next page failed.")),
    };
  };
  const [rereadPages] = useState(createIssuePageRereader);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- A refreshed first page reads the pages "Load more" had reached again from the server, so they show what changed.
  useEffect(() => {
    rereadPages(held, readPage, (environmentId, next) =>
      setPages((current) => new Map(current).set(environmentId, next)),
    );
  });
  const [loadingMore, setLoadingMore] = useState<string | null>(null);
  // One tracker group's button carries on that tracker's scopes only.
  const loadMore = async (environmentId: EnvironmentId, host: string) => {
    const page = held.get(environmentId);
    const cursors = page ? issueCursorsForHost(page.nextCursors, host) : {};
    if (!page || page.rereading || Object.keys(cursors).length === 0 || loadingMore !== null)
      return;
    setLoadingMore(`${environmentId} ${host}`);
    const result = await readPage(environmentId, cursors);
    setLoadingMore(null);
    if (activeListKey.current !== listKey) return;
    setPages((current) =>
      applyIssueContinuations(current, list.readAnswers(), listKey, [
        { environmentId, page, result, cursors },
      ]),
    );
  };

  // Rows grouped per tracker account, so a tracker that cannot be read says so where its rows
  // would be, and each tracker's rows carry on from their own cursors.
  // The server names every tracker so the menu can switch hosts, but reads only the chosen one.
  const chosenHost = trackerHost?.toLowerCase();
  // A server older than `excludeProjectIds` still answers for hidden projects.
  const shown =
    chosenHost || hiddenProjects.size > 0 || openSpace !== null
      ? new Map(
          [...held].map(([environmentId, page]) => [
            environmentId,
            {
              ...page,
              entries: page.entries.filter((entry) => !isLeftOut(environmentId, entry.projectId)),
              errors: page.errors.filter((error) => !isLeftOut(environmentId, error.projectId)),
              answer: {
                ...page.answer,
                scopes: page.answer.scopes?.filter(
                  (scope) => !isLeftOut(environmentId, scope.projectId),
                ),
                trackers: chosenHost
                  ? page.answer.trackers.filter(
                      (tracker) => tracker.host.toLowerCase() === chosenHost,
                    )
                  : page.answer.trackers,
              },
            },
          ]),
        )
      : held;
  const groups = groupIssues(shown, debouncedQuery, projects, search.order ?? "updated");
  // Yunoo's own issues join the list under the same filters. An assignee is a tracker login,
  // which no Yunoo issue has, so it leaves them out, as does a single tracker.
  const labelNames = new Set((search.label ?? []).map((label) => label.toLowerCase()));
  const order = search.order ?? "updated";
  const yunooRows =
    yunooOnly || trackerHost || search.assignee
      ? []
      : issuesForListFilters(yunooIssues, {
          state: search.status,
          involvement: search.who,
          query: debouncedQuery,
          order,
        }).filter(
          (issue) =>
            !isLeftOut(issue.environmentId, issue.projectId) &&
            // Every label chosen, as the trackers read them.
            [...labelNames].every((name) =>
              issue.labels.some((label) => label.toLowerCase() === name),
            ),
        );
  // One list, every source, newest first.
  const merged = [
    ...groups.flatMap((group) => group.rows.map((row) => ({ kind: "tracker" as const, row }))),
    ...yunooRows.map((issue) => ({ kind: "yunoo" as const, issue })),
  ];
  const items = merged.toSorted((left, right) => {
    const date = (item: (typeof merged)[number]) =>
      Date.parse(
        item.kind === "yunoo"
          ? order === "created"
            ? item.issue.createdAt
            : item.issue.updatedAt
          : order === "created"
            ? item.row.createdAt
            : item.row.updatedAt,
      );
    return date(right) - date(left);
  });
  // The new design's places beside the list: all of it, what no bot has, or one project.
  const linkedBots = useLinkedBots(framed);
  const [withoutBot, setWithoutBot] = useState(false);
  const shownItems =
    framed && withoutBot ? items.filter((item) => !issueHasBot(item, linkedBots.issues)) : items;
  const moreIssues = groups.some((group) => group.more.length > 0);
  const counts = useHeldCounts(
    JSON.stringify([listInput, openSpace === null ? null : spaceKey(spaceRefOf(openSpace))]),
    framed && !yunooOnly && !linearOnly && hiddenProjects.size === 0 && list.answers.length > 0
      ? countIssues(items, linkedBots.issues, moreIssues)
      : null,
  );
  const shownProjects = filterProjects.filter(
    (project) => !hiddenProjects.has(pullRequestProjectKey(project)),
  );
  const onlyProject = shownProjects.length === 1 ? shownProjects[0] : undefined;
  const place =
    yunooOnly || linearOnly
      ? null
      : withoutBot
        ? WITHOUT_BOT_PLACE
        : hiddenProjects.size === 0
          ? ALL_PLACE
          : onlyProject
            ? pullRequestProjectKey(onlyProject)
            : null;
  const filterScopes = issueFilterScopes(
    shown,
    projects.filter((project) => !isLeftOut(project.environmentId, project.id)),
  );

  const hostOptions = hostOptionsFor(
    [...held.values()].flatMap((page) => page.answer.trackers),
    trackerHost,
    resolve,
  );

  const updateSearch = (patch: { [Key in keyof IssuesSearch]?: IssuesSearch[Key] | undefined }) => {
    const merged = { ...search, ...patch };
    const next: IssuesSearch = {
      who: merged.who ?? search.who,
      status: merged.status ?? search.status,
      ...(merged.hideProjects?.length ? { hideProjects: merged.hideProjects } : {}),
      ...(merged.host ? { host: merged.host } : {}),
      q: merged.q || undefined,
      ...(merged.label?.length ? { label: merged.label } : {}),
      ...(merged.assignee ? { assignee: merged.assignee } : {}),
      ...(merged.order ? { order: merged.order } : {}),
      ...(merged.selectedEnvironmentId
        ? { selectedEnvironmentId: merged.selectedEnvironmentId }
        : {}),
      ...(merged.selectedProjectId ? { selectedProjectId: merged.selectedProjectId } : {}),
      ...(merged.selectedHost ? { selectedHost: merged.selectedHost } : {}),
      ...(merged.tracker ? { tracker: merged.tracker } : {}),
      ...(merged.scope ? { scope: merged.scope } : {}),
      ...(merged.key ? { key: merged.key } : {}),
      ...(merged.yunooEnvironmentId ? { yunooEnvironmentId: merged.yunooEnvironmentId } : {}),
      ...(merged.yunooIssueId ? { yunooIssueId: merged.yunooIssueId } : {}),
      ...(merged.linearIssueId ? { linearIssueId: merged.linearIssueId } : {}),
    };
    writeIssueListPreferences(issueListPreferences(next));
    void navigate({ search: next });
  };
  const clearedSelection = {
    selectedEnvironmentId: undefined,
    selectedProjectId: undefined,
    selectedHost: undefined,
    tracker: undefined,
    scope: undefined,
    key: undefined,
    yunooEnvironmentId: undefined,
    yunooIssueId: undefined,
    linearIssueId: undefined,
  } as const;

  const selectPlace = (next: string) => {
    setWithoutBot(next === WITHOUT_BOT_PLACE);
    updateSearch({
      // One project is every other one hidden, which saved views and the current design read too.
      hideProjects:
        next === ALL_PLACE || next === WITHOUT_BOT_PLACE
          ? undefined
          : filterProjects
              .filter((project) => pullRequestProjectKey(project) !== next)
              .map((project) => [project.environmentId, project.id] as const),
      ...(yunooOnly || linearOnly ? { ...clearedSelection, host: undefined } : {}),
    });
  };

  // The new design opens an issue as a page of its own, in place of the list, whichever source
  // the list shows. A tracker's keeps the panel, whose tabs then stand in the top row.
  const ticket =
    framed && !trackerSelected && search.yunooEnvironmentId && search.yunooIssueId
      ? { environmentId: search.yunooEnvironmentId, issueId: search.yunooIssueId }
      : null;

  // One shared panel for the page, with a fixed sentinel ref, as the pull-request page does.
  const rightPanelRef =
    capableEnvironments.length === 0 || yunooOnly || linearOnly ? null : ISSUES_PANEL_REF;
  const rightPanelState = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, rightPanelRef),
  );
  const selectedSurface = useRightPanelStore((state) =>
    selectSelectedRightPanelSurface(state.byThreadKey, rightPanelRef),
  );
  const panelSurface =
    selectedSurface?.kind === "issue" || selectedSurface?.kind === "pull-request"
      ? selectedSurface
      : null;
  const { active: panelAnimationsActive, durationMs } = usePanelAnimationSettings();
  const presenceValue = { activeSurface: panelSurface, surfaces: rightPanelState.surfaces };
  const presence = usePanelPresence(
    rightPanelState.isOpen && panelSurface !== null && ticket === null,
    presenceValue,
    panelAnimationsActive,
    rightPanelRef?.threadId ?? null,
    durationMs,
  );
  const renderedSurface = presence.value?.activeSurface ?? null;
  // The list stays mounted under an open issue, at the row it was opened from.
  const covered = ticket !== null || (framed && rightPanelState.isOpen && panelSurface !== null);
  // The Linear source keeps its own list, under the issue it opens.
  const [linearTab, setLinearTab] = useState<HTMLElement | null>(null);
  const linearTicket = framed && linearOnly && search.linearIssueId !== undefined;
  const panelEnvironmentId =
    (renderedSurface?.environmentId as EnvironmentId | undefined) ??
    capableEnvironments[0]?.environmentId ??
    null;

  const panelListEntry =
    renderedSurface?.kind === "issue"
      ? (groups
          .flatMap((group) => group.rows)
          .find(
            (row) =>
              row.environmentId === panelEnvironmentId &&
              issueEntryKey(row) ===
                issueEntryKey({
                  ...renderedSurface,
                  host: renderedSurface.host ?? row.host,
                  projectId: renderedSurface.projectId as ProjectId,
                }),
          ) ?? null)
      : null;

  const selectSurfaceInUrl = (surface: RightPanelSurface | null) =>
    updateSearch(
      surface?.kind === "issue"
        ? {
            selectedEnvironmentId: surface.environmentId as EnvironmentId | undefined,
            selectedProjectId: surface.projectId as ProjectId,
            selectedHost: surface.host,
            tracker: surface.tracker,
            scope: surface.scope,
            key: surface.key,
          }
        : clearedSelection,
    );

  const prefetchEntry = useIssueIntentPrefetch((target) =>
    groups.some((group) =>
      group.rows.some(
        (row) =>
          row.environmentId === target.environmentId &&
          issueEntryKey(row) === issueEntryKey(target),
      ),
    ),
  );
  const selectEntry = (entry: Omit<IssueRowTarget, "host"> & { readonly host?: string }) => {
    if (rightPanelRef === null) return;
    useRightPanelStore.getState().openIssue(rightPanelRef, entry);
    updateSearch({
      selectedEnvironmentId: entry.environmentId,
      selectedProjectId: entry.projectId,
      selectedHost: entry.host,
      tracker: entry.tracker,
      scope: entry.scope,
      key: entry.key,
      yunooEnvironmentId: undefined,
      yunooIssueId: undefined,
    });
  };

  // A link into the page names an issue before any row was pressed.
  const urlNamedIssueRef = useRef(false);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- mirrors the URL-linked issue into the right panel store, hiding it when history clears the selection
  useEffect(() => {
    const wasNamed = urlNamedIssueRef.current;
    urlNamedIssueRef.current = false;
    if (rightPanelRef === null) return;
    if (!search.tracker || !search.scope || !search.key || !search.selectedProjectId) {
      // Back past the first selection: hide the issue, keeping its tab and any open pull request.
      const store = useRightPanelStore.getState();
      const active = selectActiveRightPanelSurface(store.byThreadKey, rightPanelRef);
      if (wasNamed && active?.kind === "issue") store.close(rightPanelRef);
      return;
    }
    urlNamedIssueRef.current = true;
    useRightPanelStore.getState().openIssue(rightPanelRef, {
      ...(search.selectedEnvironmentId === undefined
        ? {}
        : { environmentId: search.selectedEnvironmentId }),
      projectId: search.selectedProjectId,
      ...(search.selectedHost === undefined ? {} : { host: search.selectedHost }),
      tracker: search.tracker,
      scope: search.scope,
      key: search.key,
    });
  }, [
    rightPanelRef,
    search.tracker,
    search.scope,
    search.key,
    search.selectedProjectId,
    search.selectedHost,
    search.selectedEnvironmentId,
  ]);

  const closeSurfaces = (surfaces: readonly RightPanelSurface[]) => {
    if (rightPanelRef === null) return;
    useRightPanelStore.getState().closeSurfaces(
      rightPanelRef,
      surfaces.map((surface) => surface.id),
    );
    selectSurfaceInUrl(
      selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, rightPanelRef),
    );
  };
  const toggleRightPanel = () => {
    if (rightPanelRef === null) return;
    if (rightPanelState.isOpen) {
      useRightPanelStore.getState().close(rightPanelRef);
      updateSearch(clearedSelection);
      return;
    }
    if (panelSurface === null) return;
    useRightPanelStore.getState().show(rightPanelRef);
    selectSurfaceInUrl(panelSurface);
  };

  const closeTicket = () => {
    if (rightPanelRef !== null) useRightPanelStore.getState().close(rightPanelRef);
    updateSearch(clearedSelection);
  };

  const rightPanelTabsRef = useRef<RightPanelTabsHandle>(null);
  const onRightPanelKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || isCommandPaletteOpen() || panelSurface === null) return;
    const command = resolveShortcutCommand(event, keybindings, {
      context: { ...getShortcutContext(), rightPanelOpen: rightPanelState.isOpen },
    });
    if (command === "rightPanel.close" && !rightPanelState.isOpen) return;
    if (command !== "rightPanel.toggle" && command !== "rightPanel.close") return;
    if (isRightPanelShortcutBlockedByContextMenu(command)) return;
    if (document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) !== null) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (command === "rightPanel.close") {
      if (!rightPanelTabsRef.current?.closeSelectedTabs()) closeSurfaces([panelSurface]);
    } else toggleRightPanel();
  });

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- subscribes to the document right panel shortcut
  useEffect(() => {
    document.addEventListener("keydown", onRightPanelKeyDown);
    return () => document.removeEventListener("keydown", onRightPanelKeyDown);
  }, []);

  // Every writable scope the workspace has, for the composer.

  const showScope =
    new Set(groups.flatMap((group) => group.rows.map((row) => row.scope.toLowerCase()))).size > 1;
  const noneAnswered = list.answers.length === 0;

  const notices = (
    <>
      {!issuesSupported ? (
        <p className="px-3 text-sm text-muted-foreground">
          <T>Update this environment's Yunoo server to browse tracker issues.</T>
        </p>
      ) : null}
      {list.error ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs">
          <span>
            <T>
              <Var>{list.error}</Var> Showing the issues that loaded.
            </T>
          </span>
          <Button size="xs" variant="outline" onClick={list.retry}>
            <T>Retry</T>
          </Button>
        </div>
      ) : null}
      {noneAnswered && list.isPending ? <PullRequestListGhost /> : null}
      {(yunooOnly || trackerHost ? [] : disconnectedYunoo).map(({ environmentId, label }) => (
        <p
          key={environmentId}
          data-testid={`yunoo-issues-disconnected-${environmentId}`}
          className="px-3 text-xs text-muted-foreground"
        >{gt`${{ label }} is disconnected. Its issues are hidden until it reconnects.`}</p>
      ))}
      {groups.map((group) => {
        const presentation = issueTrackerPresentation(group.tracker.tracker);
        return (
          <Fragment key={issueTrackerKey(group.tracker)}>
            {!group.tracker.configured ? (
              <p className="flex items-center gap-1.5 px-3 text-sm text-muted-foreground">
                <presentation.Icon aria-hidden className="size-3.5 shrink-0" />
                {group.tracker.detail === null
                  ? gt`This tracker cannot be read right now.`
                  : issueTrackerDetailText(group.tracker.detail, resolve)}
              </p>
            ) : null}
            {group.errors.map((error) => (
              <p
                key={`${error.environmentId}:${error.projectTitle}`}
                className="px-3 text-xs text-destructive"
              >
                {error.projectTitle}: {error.message}
              </p>
            ))}
          </Fragment>
        );
      })}
      {shownItems.length === 0 && yunooLoaded ? (
        <p className="px-3 text-sm text-muted-foreground">
          {debouncedQuery ? <T>Nothing matches that.</T> : <T>No issues under these filters.</T>}
        </p>
      ) : null}
    </>
  );
  const loadMoreButtons = groups.flatMap((group) => {
    const presentation = issueTrackerPresentation(group.tracker.tracker);
    return group.more.map((environmentId) => {
      const page = held.get(environmentId);
      const moreFailure = page ? issueMoreFailureForHost(page, group.tracker.host) : null;
      return (
        <Fragment key={`${issueTrackerKey(group.tracker)}:${environmentId}`}>
          {moreFailure === null ? null : (
            <p className="px-3 text-xs text-destructive">{moreFailure}</p>
          )}
          <Button
            size="sm"
            variant="ghost-muted"
            className="self-start"
            disabled={loadingMore !== null}
            onClick={() => void loadMore(environmentId, group.tracker.host)}
          >
            <presentation.Icon aria-hidden />
            {loadingMore === `${environmentId} ${group.tracker.host}` ? (
              <T>Loading…</T>
            ) : moreFailure === null ? (
              <T>Load more</T>
            ) : (
              <T>Retry</T>
            )}
          </Button>
        </Fragment>
      );
    });
  });
  // The open space uses no project: that says nothing of the trackers.
  const isSpaceBare = onlyHere !== null && filterProjects.length === 0;
  const listBody: ReactNode =
    !issuesSupported && yunooRows.length === 0 ? (
      <PullRequestsUnavailableState
        title={gt`Issues unavailable`}
        error={gt`Update this environment's Yunoo server to browse issues.`}
      />
    ) : noneAnswered && list.isPending && yunooRows.length === 0 ? (
      <PullRequestListGhost />
    ) : noneAnswered && list.error && yunooRows.length === 0 ? (
      <PullRequestsUnavailableState
        error={list.error}
        onRetry={list.retry}
        refreshing={list.isPending}
      />
    ) : everyProjectHidden ? (
      <Empty>
        <EmptyMedia variant="icon">
          <IssueGlyph.issue />
        </EmptyMedia>
        <EmptyHeader>
          <EmptyTitle>
            <T>Every project is hidden</T>
          </EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={() => updateSearch({ hideProjects: undefined })}>
            <T>Show all projects</T>
          </Button>
        </EmptyContent>
      </Empty>
    ) : groups.length === 0 && !yunooIssues.some(isInSpace) ? (
      <Empty>
        <EmptyMedia variant="icon">
          <IssueGlyph.issue />
        </EmptyMedia>
        <EmptyHeader>
          <EmptyTitle>{isSpaceBare ? <T>No issues</T> : <T>No trackers to read</T>}</EmptyTitle>
          <EmptyDescription>
            {isSpaceBare ? onlyHere : <T>Add a project whose remote is on a supported tracker.</T>}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    ) : framed ? (
      <>
        <ListNotices>{notices}</ListNotices>
        <IssueList
          items={shownItems}
          projects={projects}
          bots={botEntries}
          linkedBots={linkedBots.issues}
          byCreation={order === "created"}
          more={moreIssues}
          selected={panelListEntry}
          environmentLabels={capableEnvironments.length > 1 ? environmentLabels : null}
          onSelect={selectEntry}
          onIntent={prefetchEntry}
        />
        <ListNotices>{loadMoreButtons}</ListNotices>
      </>
    ) : (
      <div className="flex flex-col gap-6">
        {notices}
        <ul className="flex flex-col gap-1">
          {items.map((item) =>
            item.kind === "yunoo" ? (
              <YunooIssueRow
                key={`yunoo:${environmentKey(item.issue.environmentId, item.issue.id)}`}
                issue={item.issue}
                bots={botsOfEnvironment(botEntries, item.issue.environmentId)}
                showEnvironment={hasSeveralIssueEnvironments(yunooIssues)}
                selected={false}
                compact={false}
                showSource
              />
            ) : (
              <li key={`${item.row.environmentId}:${issueEntryKey(item.row)}`}>
                <IssueRow
                  entry={item.row}
                  selected={item.row === panelListEntry}
                  showScope={showScope}
                  {...(capableEnvironments.length > 1 &&
                  environmentLabels.has(item.row.environmentId)
                    ? { environmentLabel: environmentLabels.get(item.row.environmentId) }
                    : {})}
                  onSelect={selectEntry}
                  onIntent={prefetchEntry}
                />
              </li>
            ),
          )}
        </ul>
        {loadMoreButtons}
      </div>
    );

  // Where the issues come from: every source, Yunoo itself, or one tracker.
  const sourceMenu = {
    label: gt`Filter by source`,
    value: yunooOnly ? YUNOO_SOURCE : linearOnly ? LINEAR_SOURCE : (trackerHost ?? ""),
    options: hostOptions,
    onChange: (host: string) =>
      updateSearch({
        host: host || undefined,
        // A tracker issue left open would keep the page on the full list.
        ...(host === YUNOO_SOURCE || host === LINEAR_SOURCE
          ? clearedSelection
          : { yunooEnvironmentId: undefined, yunooIssueId: undefined, linearIssueId: undefined }),
      }),
  };

  const breadcrumb = (
    <WorkspaceBreadcrumb ariaLabel={gt`Issues breadcrumb`}>
      <WorkspaceBreadcrumbItem current={openYunooIssue === undefined}>
        {openYunooIssue === undefined ? (
          <h1 className="truncate">
            <T context="page title, list of issues">Issues</T>
          </h1>
        ) : (
          <Link
            to="/issues"
            from="/issues"
            search={(prev) => ({
              ...prev,
              yunooEnvironmentId: undefined,
              yunooIssueId: undefined,
            })}
          >
            <T context="page title, list of issues">Issues</T>
          </Link>
        )}
      </WorkspaceBreadcrumbItem>
      {openYunooIssue === undefined ? null : (
        <>
          <li aria-hidden="true" className="text-icon-muted">
            /
          </li>
          <WorkspaceBreadcrumbItem current>{openYunooIssue.identifier}</WorkspaceBreadcrumbItem>
        </>
      )}
    </WorkspaceBreadcrumb>
  );
  const panelControls = (
    <PanelLayoutControls
      showTerminalControl={false}
      showThreadPanelControl={false}
      terminalAvailable={false}
      terminalOpen={false}
      terminalShortcutLabel={null}
      threadPanelOpen={false}
      threadPanelPresentation="inline"
      threadPanelShortcutLabel={null}
      onToggleThreadPanel={() => undefined}
      rightPanelAvailable={panelSurface !== null}
      rightPanelOpen={rightPanelState.isOpen}
      rightPanelShortcutLabel={shortcutLabelForCommand(keybindings, "rightPanel.toggle")}
      rightPanelUnavailableLabel={gt`Select an issue first`}
      onToggleTerminal={() => undefined}
      onToggleRightPanel={toggleRightPanel}
    />
  );
  const searchInput = (
    <PullRequestSearchInput
      value={search.q ?? ""}
      label={gt`Search issues`}
      placeholder={gt`Search issues`}
      busy={(search.q ?? "") !== debouncedQuery || (debouncedQuery.length > 0 && list.isPending)}
      onChange={(q) => updateSearch({ q: q || undefined })}
      onSubmit={(q) => updateSearch({ q: q || undefined })}
    />
  );
  const filters = {
    state: search.status,
    stateOptions: resolveFilterOptions(STATE_TABS, resolve),
    onState: (status) => updateSearch({ status }),
    involvement: search.who,
    involvementOptions: resolveFilterOptions(INVOLVEMENT_TABS, resolve),
    onInvolvement: (who) => updateSearch({ who }),
    scopes: filterScopes,
    labels: search.label ?? [],
    onLabels: (label) => updateSearch({ label }),
    assignee: search.assignee,
    onAssignee: (assignee) => updateSearch({ assignee }),
    projects: filterProjects,
    hiddenProjects: hiddenProjects,
    onHiddenProjects: (hideProjects) => updateSearch({ hideProjects }),
  } satisfies ComponentProps<typeof IssueFiltersMenu>;
  const savedViewsMenu = (
    <SavedViewsMenu
      iconOnly={framed}
      kind={ISSUE_SAVED_VIEWS}
      preferences={search}
      onApply={(view) => {
        setWithoutBot(false);
        // Explicit clears replace the old list scope; the selected issue stays open.
        updateSearch({
          who: view.who,
          status: view.status,
          hideProjects: view.hideProjects,
          host: view.host,
          q: view.q,
          label: view.label,
          assignee: view.assignee,
          order: view.order,
          yunooEnvironmentId: undefined,
          yunooIssueId: undefined,
        });
      }}
    />
  );
  const listTools =
    yunooOnly || linearOnly ? null : (
      <>
        <ListSearch label={gt`Search issues`} value={search.q ?? ""}>
          {searchInput}
        </ListSearch>
        <IssueFiltersMenu
          {...filters}
          tool={{
            trigger: (
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`Filter and sort`}
                title={gt`Filter and sort`}
              />
            ),
            icon: (
              <FilterIcon
                active={
                  search.who !== "all" ||
                  Boolean(search.label?.length || search.assignee || search.order || trackerHost)
                }
              />
            ),
            items: (
              <>
                <PullRequestFilterRadioSubmenu
                  label={gt({ context: "verb, button that sorts a list" })`Sort`}
                  value={search.order ?? "updated"}
                  options={resolveFilterOptions(SORT_OPTIONS, resolve)}
                  onChange={(next) =>
                    updateSearch({ order: next === "created" ? "created" : undefined })
                  }
                />
                <PullRequestFilterRadioSubmenu
                  label={gt`Source`}
                  value={sourceMenu.value}
                  options={hostOptions}
                  onChange={sourceMenu.onChange}
                />
                <MenuSeparator />
              </>
            ),
          }}
        />
        {savedViewsMenu}
        <ListTool label={gt`Refresh issues`} onClick={list.refresh} disabled={list.isPending}>
          <RefreshIcon refreshing={list.isPending} />
        </ListTool>
      </>
    );
  // The new design: the page's places in the bar, its tabs and tools in the top row.
  const frameParts = framed ? (
    <>
      <FrameList title={gt({ context: "page title, list of issues" })`Issues`}>
        <IssuePlaces
          projects={filterProjects.length > 1 ? filterProjects : []}
          counts={counts}
          place={place}
          onPlace={selectPlace}
        />
      </FrameList>
      {covered || linearTicket ? null : (
        <FrameTopRow>
          {yunooOnly || linearOnly ? (
            <header className="flex items-center gap-3">{breadcrumb}</header>
          ) : (
            <TabRow
              label={gt({ context: "issue state filter" })`State`}
              value={search.status}
              onValueChange={(status) => updateSearch({ status })}
            >
              <RowTab value="all">{gt({ context: "issue filter" })`All`}</RowTab>
              <RowTab value="open">{gt({ context: "issues that are open" })`Open`}</RowTab>
              <RowTab value="closed">{gt({ context: "issue state" })`Done`}</RowTab>
            </TabRow>
          )}
        </FrameTopRow>
      )}
      {covered || linearTicket ? null : (
        <FrameTools>
          <div className="flex h-full items-center gap-1" data-workspace-titlebar-controls>
            {listTools}
            <PageButton
              className="border-nd-line bg-transparent"
              disabled={!canCreate}
              onClick={openCreate}
            >
              <PlusIcon aria-hidden />
              <span className="max-md:sr-only">
                <T>New issue</T>
              </span>
            </PageButton>
            {panelSurface === null ? null : panelControls}
          </div>
        </FrameTools>
      )}
    </>
  ) : null;

  return (
    <SidebarInset
      {...workspaceAreaProps("issues", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      panels
    >
      <div className="relative flex min-h-0 flex-1">
        <div
          className={cn(
            "@container/issue-list flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background",
            covered ? "w-0 flex-none overflow-hidden" : framed && FRAME_PANEL_CLASS,
          )}
          inert={covered}
        >
          {framed ? (
            frameParts
          ) : (
            <WorkspacePageHeader
              electron={isElectron}
              reserveNativeControls={!rightPanelState.isOpen}
              className="relative bg-background"
            >
              {breadcrumb}
              <div className="min-w-0 flex-1" />
              <div
                className="flex items-center gap-1 [-webkit-app-region:no-drag]"
                data-workspace-titlebar-controls
              >
                <Button size="sm" disabled={!canCreate} onClick={openCreate}>
                  <PlusIcon aria-hidden />
                  <T>New issue</T>
                  <Kbd>C</Kbd>
                </Button>
                {panelControls}
              </div>
            </WorkspacePageHeader>
          )}

          {linearTicket ? (
            <>
              <FrameTopRow>
                <div className="flex items-center gap-1.5">
                  <BackToIssues onBack={closeTicket} />
                  <span ref={setLinearTab} className="flex min-w-0" />
                </div>
              </FrameTopRow>
              <CloseTicket onClose={closeTicket} />
            </>
          ) : null}
          {linearOnly ? (
            <div className="flex min-h-0 flex-1">
              <LinearIssuesView
                selectedIssueId={search.linearIssueId}
                onSelect={(linearIssueId) => updateSearch({ linearIssueId })}
                tabSlot={linearTab}
                leading={<FilterMenu {...sourceMenu} />}
              />
            </div>
          ) : yunooOnly ? (
            <div className="flex min-h-0 flex-1">
              <YunooIssuesView
                {...(ticket === null && search.yunooEnvironmentId && search.yunooIssueId
                  ? {
                      selected: {
                        environmentId: search.yunooEnvironmentId,
                        issueId: search.yunooIssueId,
                      },
                    }
                  : {})}
                onCreate={openCreate}
                leading={<FilterMenu {...sourceMenu} />}
              />
            </div>
          ) : framed ? (
            <div className="min-h-0 flex-1 overflow-y-auto">{listBody}</div>
          ) : (
            <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
              <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 basis-full @lg/issue-list:min-w-48 @lg/issue-list:basis-0 @lg/issue-list:flex-1">
                    {searchInput}
                  </div>
                  <PullRequestCompactFilterMenu
                    label={gt`Sort issues`}
                    triggerIcon={<ArrowDownUpIcon aria-hidden className="size-4" />}
                    triggerLabel={gt({ context: "verb, button that sorts a list" })`Sort`}
                    outlined
                    value={search.order ?? "updated"}
                    options={resolveFilterOptions(SORT_OPTIONS, resolve)}
                    onChange={(order) =>
                      updateSearch({ order: order === "created" ? "created" : undefined })
                    }
                  />
                  <IssueFiltersMenu {...filters} />
                  {savedViewsMenu}
                  <FilterMenu {...sourceMenu} />
                  <Button
                    size="icon"
                    variant="outline"
                    aria-label={gt`Refresh issues`}
                    onClick={list.refresh}
                    disabled={list.isPending}
                  >
                    <RefreshIcon size="md" refreshing={list.isPending} />
                  </Button>
                </div>
                {listBody}
              </WorkspacePageContainer>
            </div>
          )}
        </div>

        {ticket === null ? null : (
          <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", FRAME_PANEL_CLASS)}>
            <FrameTopRow>
              <div className="flex items-center gap-1.5">
                <BackToIssues onBack={closeTicket} />
                {openYunooIssue === undefined ? null : (
                  <TicketTab>{openYunooIssue.identifier}</TicketTab>
                )}
              </div>
            </FrameTopRow>
            {openYunooIssue === undefined ? (
              <YunooIssueMissing
                environmentId={ticket.environmentId}
                loaded={yunooLoaded}
                disconnected={disconnectedYunoo}
              />
            ) : (
              <YunooTicket
                key={environmentKey(ticket.environmentId, ticket.issueId)}
                issue={openYunooIssue}
                environmentId={ticket.environmentId}
                bots={botsOfEnvironment(botEntries, ticket.environmentId)}
                project={projects.find(
                  (project) =>
                    project.environmentId === ticket.environmentId &&
                    project.id === openYunooIssue.projectId,
                )}
              />
            )}
          </div>
        )}
        {covered ? <CloseTicket onClose={closeTicket} /> : null}
        {(framed ? covered && ticket === null : presence.present) &&
        renderedSurface &&
        panelEnvironmentId !== null &&
        rightPanelRef !== null ? (
          <RightPanelTabs
            ref={rightPanelTabsRef}
            mode="inline"
            {...(framed
              ? {
                  maximized: true,
                  topRowStart: <BackToIssues onBack={closeTicket} />,
                  restoreFocusOnUnmount: (origin) => origin,
                }
              : { open: rightPanelState.isOpen })}
            keybindings={keybindings}
            getShortcutContext={getShortcutContext}
            widthStorageKey="yunoo:issue-panel-width"
            defaultWidth={typeof window === "undefined" ? 640 : Math.floor(window.innerWidth / 2)}
            surfaces={presence.value?.surfaces ?? []}
            environmentId={panelEnvironmentId}
            activeSurfaceId={renderedSurface.id}
            pendingSurfaceIds={EMPTY_SET}
            previewSessions={EMPTY_RECORD}
            desktopByTabId={EMPTY_RECORD}
            terminalLabelsById={EMPTY_MAP}
            onActivate={(surface) => {
              useRightPanelStore.getState().activateSurface(rightPanelRef, surface.id);
              selectSurfaceInUrl(surface);
            }}
            onCloseSurface={(surface) => closeSurfaces([surface])}
            onCloseSelectedSurfaces={closeSurfaces}
            onCloseOtherSurfaces={(surface) => {
              useRightPanelStore.getState().closeOtherSurfaces(rightPanelRef, surface.id);
              selectSurfaceInUrl(surface);
            }}
            onCloseSurfacesToRight={(surface) => {
              useRightPanelStore.getState().closeSurfacesToRight(rightPanelRef, surface.id);
              selectSurfaceInUrl(
                selectActiveRightPanelSurface(
                  useRightPanelStore.getState().byThreadKey,
                  rightPanelRef,
                ),
              );
            }}
            onCloseAllSurfaces={() => {
              useRightPanelStore.getState().closeAllSurfaces(rightPanelRef);
              selectSurfaceInUrl(null);
            }}
            onMoveSurfaces={(surfaceIds, targetId) =>
              useRightPanelStore.getState().moveSurfaces(rightPanelRef, surfaceIds, targetId)
            }
            onCopyFilePath={() => undefined}
            onAddBrowser={() => undefined}
            onAddBrowserInProfile={() => undefined}
            onAddTerminal={() => undefined}
            onAddDiff={() => undefined}
            onAddFiles={() => undefined}
            onAddPullRequest={() => undefined}
            onAddPullRequests={() => undefined}
            onAddDevice={() => undefined}
            browserAvailable={false}
            terminalAvailable={false}
            diffAvailable={false}
            filesAvailable={false}
            pullRequestAvailable={false}
            pullRequestsAvailable={false}
            deviceAvailable={false}
          >
            <PullRequestMarkdownPanelContext value={rightPanelRef}>
              {renderedSurface.kind === "issue" ? (
                <IssueDetailPanel
                  key={`${panelEnvironmentId}:${renderedSurface.id}`}
                  environmentId={panelEnvironmentId}
                  listEntry={panelListEntry}
                  onPage={framed}
                  reference={issuePanelReference({
                    projectId: renderedSurface.projectId as ProjectId,
                    tracker: renderedSurface.tracker as IssueTrackerKind,
                    host: renderedSurface.host,
                    scope: renderedSurface.scope,
                    key: renderedSurface.key,
                  })}
                  onSelectPullRequest={(reference) => {
                    useRightPanelStore.getState().openPullRequest(rightPanelRef, {
                      projectId: reference.projectId,
                      repository: reference.repository,
                      number: reference.number,
                      ...(reference.host === undefined ? {} : { host: reference.host }),
                      environmentId: panelEnvironmentId,
                    });
                  }}
                  onSelectIssue={({ host, ...reference }) =>
                    selectEntry({
                      ...reference,
                      ...(host === undefined ? {} : { host }),
                      environmentId: panelEnvironmentId,
                    })
                  }
                />
              ) : (
                <PullRequestDetailPanel
                  key={renderedSurface.id}
                  getShortcutContext={getShortcutContext}
                  shortcutsEnabled={panelSurface?.id === renderedSurface.id}
                  environmentId={panelEnvironmentId}
                  reference={{
                    projectId: (renderedSurface as PullRequestSurface).projectId as ProjectId,
                    repository: (renderedSurface as PullRequestSurface).repository,
                    number: (renderedSurface as PullRequestSurface).number,
                    ...((renderedSurface as PullRequestSurface).host
                      ? { host: (renderedSurface as PullRequestSurface).host }
                      : {}),
                  }}
                />
              )}
            </PullRequestMarkdownPanelContext>
          </RightPanelTabs>
        ) : null}
      </div>
      <YunooNewIssue open={creating} onOpenChange={setCreating} />
    </SidebarInset>
  );
}

function FilterMenu<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: Value;
  options: ReadonlyArray<PullRequestFilterOption<Value>>;
  onChange: (value: Value) => void;
}) {
  const current = options.find((option) => option.value === value) ?? options[0];
  if (!current) return null;
  return (
    <Menu>
      <MenuTrigger aria-label={`${label}: ${current.label}`} render={<Button variant="outline" />}>
        <PullRequestFilterOptionIcon option={current} />
        <span className="truncate">{current.label}</span>
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuRadioGroup value={value} onValueChange={(next) => onChange(next as Value)}>
          {options.map((option) => (
            <MenuRadioItem
              key={option.value}
              value={option.value}
              disabled={option.unavailable !== undefined}
            >
              <span className="flex min-w-0 items-center gap-2">
                <PullRequestFilterOptionIcon option={option} />
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
