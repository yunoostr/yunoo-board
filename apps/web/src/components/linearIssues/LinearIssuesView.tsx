import { issueTrackerBindings } from "@yunoo/client-runtime/state/issue-trackers";
import {
  LINEAR_DEFAULT_VIEWS,
  filterLinearIssues,
  groupLinearIssues,
  linearDetailProject,
  linearIssueRange,
  sortLinearIssues,
  type LinearDefaultViewKey,
  type LinearIssueFilterNode,
  type LinearIssueGroup,
} from "@yunoo/client-runtime/linear-issues";
import {
  linearViewDisplay,
  linearViewFilter,
  linearViewSections,
  type LinearFavoriteEntry,
} from "@yunoo/client-runtime/linear-views";
import {
  IssueTrackerKind,
  LINEAR_UPDATE_ISSUES_LIMIT,
  type LinearCustomView,
  type LinearIssue,
  type LinearIssueChange,
  type LinearWorkspace,
} from "@yunoo/contracts";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ExternalLinkIcon, EyeOffIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useProjects } from "~/state/entities";
import { issueTrackerEnvironment } from "~/state/issueTrackers";
import {
  useLinearIssueWrite,
  useLinearViewIssues,
  useLinearWorkspaceCopy,
  useLinearWorkspaces,
  type LinearWorkspaceEntry,
} from "~/state/linearWorkspace";
import { useEnvironmentQueryData } from "~/state/query";
import { OWNS_KEYS } from "../inbox/useInboxShortcut";
import { IssueDetailPanel } from "../issue/IssueDetailPanel";
import { PullRequestSearchInput } from "../pullRequest/PullRequestListFilters";
import { PullRequestsUnavailableState } from "../pullRequest/PullRequestsUnavailableState";
import { Button } from "../ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  LINEAR_ACTION_KEYS,
  LinearIssueActionMenu,
  LinearSelectionBar,
  pointAnchor,
  type LinearActionMenuState,
} from "./LinearIssueActions";
import { LinearIssueDisplayMenu, LinearIssueFilterBar } from "./LinearIssueFilterBar";
import {
  LINEAR_PRIORITY_LEVEL,
  LinearIssueRow,
  LinearPriorityIcon,
  LinearStatusIcon,
  linearRecords,
  type LinearRecords,
} from "./LinearIssueRow";
import {
  useLinearIssuePagePreferences,
  type LinearIssuePagePreferences,
} from "./linearIssuePagePreferences";
import { LinearViewsMenu } from "./LinearViewsMenu";
import { useYunooIssueLabels } from "../yunooIssues/useYunooIssueLabels";

const LINEAR_TRACKER = IssueTrackerKind.make("linear");

type ListRow =
  | { readonly kind: "heading"; readonly key: string; readonly group: LinearIssueGroup }
  | { readonly kind: "issue"; readonly key: string; readonly issue: LinearIssue };

const MY_ISSUES: ReadonlyArray<LinearDefaultViewKey> = [
  "myIssues",
  "myIssuesCreatedByMe",
  "myIssuesSubscribedTo",
];

/** The preferences back on a built-in view: no saved view, nor what was changed on it. */
const withoutSavedView = ({
  customViewId: _customViewId,
  viewDisplay: _viewDisplay,
  ...rest
}: LinearIssuePagePreferences): LinearIssuePagePreferences => rest;

const NONE: ReadonlySet<string> = new Set();

const workspaceKey = (entry: {
  readonly environmentId?: string | undefined;
  readonly accountId?: string | undefined;
}) => `${entry.environmentId}:${entry.accountId ?? ""}`;

/**
 * The Linear source of the issues page: one connected workspace, read from the server's copy,
 * with Linear's built-in views, filters, grouping and ordering worked out on the client.
 */
export function LinearIssuesView(props: {
  /** The issue open beside the list. */
  readonly selectedIssueId: string | undefined;
  readonly onSelect: (issueId: string | undefined) => void;
  /** Sits before the views: the page's source menu. */
  readonly leading?: ReactNode;
}) {
  const gt = useGT();
  const { workspaces, status: listStatus, environments } = useLinearWorkspaces();
  const [preferences, setPreferences] = useLinearIssuePagePreferences();
  const target =
    workspaces.find((entry) => workspaceKey(entry) === workspaceKey(preferences)) ??
    workspaces[0] ??
    null;
  const { copy, error, status } = useLinearWorkspaceCopy(target);

  const header = (picker: ReactNode) => (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
      {props.leading}
      {picker}
    </div>
  );
  const message = (body: ReactNode) => (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {header(null)}
      {body}
    </div>
  );

  if (listStatus === "unsupported" || status === "unsupported") {
    return message(
      <PullRequestsUnavailableState
        title={gt`Linear unavailable`}
        error={gt`Update this environment's Yunoo server to browse a Linear workspace.`}
      />,
    );
  }
  if (target === null && environments === 0) {
    return message(
      <Empty>
        <EmptyHeader>
          <EmptyTitle>
            <T>No environment connected</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>Linear is read through a Yunoo server. Connect one to browse a workspace.</T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>,
    );
  }
  if (target === null) {
    return message(
      listStatus === "loading" ? (
        <Centered>
          <Spinner size="lg" tone="muted" />
        </Centered>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>
              <T>No Linear workspace connected</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>Add your Linear API key in Settings to browse its issues here.</T>
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" render={<Link to="/settings/source-control" />}>
              <T>Open Settings</T>
            </Button>
          </EmptyContent>
        </Empty>
      ),
    );
  }
  if (copy === null) {
    return message(
      error !== null && status === "failed" ? (
        <PullRequestsUnavailableState error={error} />
      ) : (
        <Centered>
          <Spinner size="lg" tone="muted" />
        </Centered>
      ),
    );
  }
  return (
    <LinearWorkspaceIssues
      key={workspaceKey(target)}
      target={target}
      workspaces={workspaces}
      workspace={copy.workspace}
      issues={copy.issues}
      failure={copy.status?.failure?.detail ?? null}
      selectedIssueId={props.selectedIssueId}
      onSelect={props.onSelect}
      onWorkspace={(entry) =>
        setPreferences({
          ...preferences,
          environmentId: entry.environmentId,
          accountId: entry.accountId,
          conditions: [],
        })
      }
      leading={props.leading}
    />
  );
}

function Centered(props: { readonly children: ReactNode }) {
  return <div className="flex flex-1 items-center justify-center">{props.children}</div>;
}

function LinearWorkspaceIssues(props: {
  readonly target: LinearWorkspaceEntry;
  readonly workspaces: ReadonlyArray<LinearWorkspaceEntry>;
  readonly workspace: LinearWorkspace;
  readonly issues: ReadonlyArray<LinearIssue>;
  /** Why the copy is older than Linear, when it is. */
  readonly failure: string | null;
  readonly selectedIssueId: string | undefined;
  readonly onSelect: (issueId: string | undefined) => void;
  readonly onWorkspace: (entry: LinearWorkspaceEntry) => void;
  readonly leading?: ReactNode;
}) {
  const gt = useGT();
  const { workspace, target } = props;
  const [preferences, setPreferences] = useLinearIssuePagePreferences();
  const [text, setText] = useState("");
  const [focusedId, setFocusedId] = useState<string | null>(null);
  // "This week" is dated from when the page opened; a session spanning days keeps its window.
  const [now] = useState(() => Date.now());
  const searchRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<LegendListRef | null>(null);
  /** The list's own box: Enter opens the focused issue only from inside it. */
  const listBoxRef = useRef<HTMLDivElement>(null);
  /** The issue under the pointer, which the action keys change first. */
  const hoveredRef = useRef<string | null>(null);
  const { allowed, write } = useLinearIssueWrite(target);
  const [menu, setMenu] = useState<LinearActionMenuState | null>(null);
  // Checked issues, and issues changed here, belong to one view: another view starts afresh.
  const viewKey = JSON.stringify([
    preferences.view,
    preferences.customViewId ?? null,
    preferences.conditions,
    text,
  ]);
  const [scope, setScope] = useState({ key: viewKey, checked: NONE, last: "", kept: NONE });
  if (scope.key !== viewKey) setScope({ key: viewKey, checked: NONE, last: "", kept: NONE });
  const current = scope.key === viewKey;
  const checkedIds = current ? scope.checked : NONE;
  /** Changed here and no longer in the view: shown until the view changes, as Linear does. */
  const kept = current ? scope.kept : NONE;

  const view = LINEAR_DEFAULT_VIEWS.find((entry) => entry.key === preferences.view);
  const hidden = new Set(preferences.hiddenViews);
  const sections = linearViewSections(workspace, hidden);
  // A saved view deleted or hidden since falls back to the built-in view.
  const customView = workspace.views.find(
    (entry) =>
      entry.id === preferences.customViewId && entry.modelName === "Issue" && !hidden.has(entry.id),
  );
  const viewFilter = customView === undefined ? null : linearViewFilter(customView, workspace);
  // A filter the client cannot run: Linear lists the view's issues, the copy supplies them.
  const listed = useLinearViewIssues(
    customView !== undefined && viewFilter === null ? target : null,
    customView?.id ?? null,
  );
  const viewConditions: ReadonlyArray<LinearIssueFilterNode> | null =
    customView === undefined
      ? (view?.conditions ?? [])
      : viewFilter !== null
        ? [viewFilter]
        : listed.issueIds === null
          ? null
          : [
              listed.issueIds.length === 0
                ? { or: [] }
                : { field: "issue", values: listed.issueIds },
            ];
  const display =
    customView === undefined
      ? {
          grouping: preferences.grouping,
          ordering: preferences.ordering,
          completed: preferences.completed,
          reversed: false,
          subIssues: true,
        }
      : { ...linearViewDisplay(customView), ...preferences.viewDisplay };
  const matching =
    viewConditions === null
      ? []
      : filterLinearIssues(
          props.issues,
          workspace,
          {
            conditions: [...viewConditions, ...preferences.conditions],
            text,
            completed: display.completed,
            subIssues: display.subIssues,
          },
          now,
        );
  const matched = new Set(matching.map((issue) => issue.id));
  const issues =
    kept.size === 0 || viewConditions === null
      ? matching
      : [
          ...matching,
          ...props.issues.filter((issue) => kept.has(issue.id) && !matched.has(issue.id)),
        ];
  const groups = groupLinearIssues(
    sortLinearIssues(issues, display.ordering, display.reversed),
    display.grouping,
    workspace,
  );
  const order = groups.flatMap((group) => group.issues);
  // One flat list for the virtualizer: each group's heading, then its issues.
  const rows: ReadonlyArray<ListRow> = groups.flatMap((group) => [
    ...(display.grouping === "none"
      ? []
      : [{ kind: "heading" as const, key: `heading:${group.key}`, group }]),
    ...group.issues.map((issue) => ({
      kind: "issue" as const,
      key: `${group.key}:${issue.id}`,
      issue,
    })),
  ]);
  const records = linearRecords(workspace);
  const selected =
    props.selectedIssueId === undefined
      ? undefined
      : props.issues.find((issue) => issue.id === props.selectedIssueId);

  // Only what the list still shows stays checked.
  const checked = order.filter((issue) => checkedIds.has(issue.id)).map((issue) => issue.id);

  const check = (issue: LinearIssue, range: boolean) => {
    const ids = range ? linearIssueRange(order, scope.last, issue.id) : [issue.id];
    const on = range || !checkedIds.has(issue.id);
    const next = new Set(checkedIds);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setScope({ ...scope, checked: next, last: issue.id });
  };
  const clearChecked = () => setScope({ ...scope, checked: NONE, last: "" });
  /** The checked issues when the one acted on is among them, as in Linear; else that one. */
  const actedOn = (issueId: string | null): ReadonlyArray<string> =>
    checked.length > 0 && (issueId === null || checkedIds.has(issueId))
      ? checked
      : issueId === null
        ? []
        : [issueId];
  /** Opens the actions, unless they would change more issues than one write may. */
  const openMenu = (next: LinearActionMenuState) => {
    if (next.issueIds.length <= LINEAR_UPDATE_ISSUES_LIMIT) {
      setMenu(next);
      return;
    }
    toastManager.add({
      type: "warning",
      title: gt`Select at most ${{ limit: LINEAR_UPDATE_ISSUES_LIMIT }} issues to change them together.`,
    });
  };
  const change = (issueIds: ReadonlyArray<string>, next: LinearIssueChange) => {
    setScope((latest) => ({ ...latest, kept: new Set([...latest.kept, ...issueIds]) }));
    void write(issueIds, next).then(({ error }) => {
      if (error === null) return;
      // The server says how many issues changed, when some did.
      toastManager.add({
        type: "error",
        title: gt`Linear did not take every change`,
        description: error || gt`The issues Linear did not change are back as they were.`,
      });
    });
  };

  const open = (issue: LinearIssue) => {
    setFocusedId(issue.id);
    props.onSelect(issue.id);
  };
  const step = (by: 1 | -1) => {
    const from = order.findIndex((issue) => issue.id === (selected?.id ?? focusedId));
    const next = order[from === -1 ? (by === 1 ? 0 : order.length - 1) : from + by];
    if (next === undefined) return;
    setFocusedId(next.id);
    // With the detail open, the next issue opens in it, as in the inbox.
    if (selected !== undefined) props.onSelect(next.id);
    const index = rows.findIndex((row) => row.kind === "issue" && row.issue.id === next.id);
    if (index !== -1) void listRef.current?.scrollIndexIntoView({ index, animated: false });
  };
  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const inField = event.target instanceof Element && event.target.closest(OWNS_KEYS) !== null;
    if (event.key === "Escape") {
      if (inField || document.querySelector("[role=dialog], [role=menu]") !== null) return;
      if (checked.length > 0) clearChecked();
      else if (selected !== undefined) props.onSelect(undefined);
      else if (focusedId !== null) setFocusedId(null);
      else return;
      event.preventDefault();
      return;
    }
    if (inField || event.repeat) return;
    const field = LINEAR_ACTION_KEYS[event.key];
    if (allowed && (field !== undefined || event.key === "x")) {
      // An issue the list no longer shows is not acted on.
      const id =
        [hoveredRef.current, focusedId, selected?.id].find(
          (candidate) => candidate != null && order.some((issue) => issue.id === candidate),
        ) ?? null;
      if (event.key === "x") {
        const issue = order.find((entry) => entry.id === id);
        if (issue === undefined) return;
        event.preventDefault();
        check(issue, false);
        return;
      }
      const issueIds = actedOn(checked.length > 0 ? null : id);
      if (field === undefined || issueIds.length === 0) return;
      event.preventDefault();
      const row =
        id === null
          ? null
          : listBoxRef.current?.querySelector(`[data-issue-id="${CSS.escape(id)}"]`);
      openMenu({ issueIds, field, anchor: row ?? listBoxRef.current ?? document.body });
      return;
    }
    if (event.key === "/") {
      event.preventDefault();
      searchRef.current?.querySelector("input")?.focus();
    } else if (event.key === "j" || event.key === "k") {
      event.preventDefault();
      step(event.key === "j" ? 1 : -1);
    } else if (event.key === "Enter") {
      // A button outside the list (Filter, Display, a view) keeps its own Enter.
      const target = event.target;
      if (
        target instanceof Element &&
        target !== document.body &&
        listBoxRef.current?.contains(target) !== true
      ) {
        return;
      }
      const focused = order.find((issue) => issue.id === focusedId);
      if (focused === undefined) return;
      event.preventDefault();
      open(focused);
    }
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- holds the list's keyboard shortcuts while the source is shown
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onKeyDown]);

  const viewNames: Record<LinearDefaultViewKey, string> = {
    myIssues: gt`Assigned`,
    myIssuesCreatedByMe: gt({ context: "issues I created" })`Created`,
    myIssuesSubscribedTo: gt`Subscribed`,
    activeIssues: gt`Active`,
    backlog: gt`Backlog`,
    allIssues: gt`All issues`,
    triage: gt`Triage`,
  };
  const tabs: ReadonlyArray<{ readonly key: LinearDefaultViewKey; readonly name: string }> = [
    { key: "myIssues", name: gt`My issues` },
    { key: "activeIssues", name: viewNames.activeIssues },
    { key: "backlog", name: viewNames.backlog },
    { key: "allIssues", name: viewNames.allIssues },
    ...(workspace.teams.some((team) => team.triageEnabled)
      ? [{ key: "triage" as const, name: viewNames.triage }]
      : []),
  ];
  const mine = customView === undefined && MY_ISSUES.includes(preferences.view);
  const pickView = (
    key: LinearDefaultViewKey,
    conditions: LinearIssuePagePreferences["conditions"] = [],
  ) => {
    setPreferences({ ...withoutSavedView(preferences), view: key, conditions });
    setFocusedId(null);
  };
  const pickSavedView = (saved: LinearCustomView) => {
    setPreferences({ ...withoutSavedView(preferences), customViewId: saved.id, conditions: [] });
    setFocusedId(null);
  };
  const pickFavorite = (entry: LinearFavoriteEntry) => {
    switch (entry.kind) {
      case "view":
        return pickSavedView(entry.view);
      case "builtIn":
        return pickView(
          entry.viewType,
          entry.teamId === null ? [] : [{ field: "team", values: [entry.teamId] }],
        );
      case "project":
        return pickView("allIssues", [{ field: "project", values: [entry.projectId] }]);
      case "cycle":
        return pickView("allIssues", [{ field: "cycle", values: [entry.cycleId] }]);
      case "folder":
        return;
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {props.failure === null ? null : (
        <p role="status" className="border-b bg-muted/40 px-4 py-2 text-sm">
          {gt`Linear could not be read again: ${{ detail: props.failure }} Showing the last copy.`}
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-col",
            selected === undefined
              ? "flex-1"
              : "hidden md:flex md:w-[26rem] md:shrink-0 md:border-e",
          )}
        >
          <div className="flex flex-col gap-2 border-b px-4 py-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {props.leading}
              {props.workspaces.length > 1 ? (
                <WorkspacePicker
                  workspaces={props.workspaces}
                  current={target}
                  onChange={props.onWorkspace}
                />
              ) : null}
              <ToggleGroup
                aria-label={gt`Built-in views`}
                value={customView === undefined ? [mine ? "myIssues" : preferences.view] : []}
                onValueChange={(next) => {
                  const tab = tabs.find((entry) => entry.key === next[0]);
                  if (tab !== undefined) pickView(tab.key);
                }}
              >
                {tabs.map((tab) => (
                  <Toggle key={tab.key} value={tab.key}>
                    {tab.name}
                  </Toggle>
                ))}
              </ToggleGroup>
              <LinearViewsMenu
                workspace={workspace}
                sections={sections}
                current={customView}
                defaultViewNames={viewNames}
                onView={pickSavedView}
                onFavorite={pickFavorite}
                onShow={(shown) =>
                  setPreferences({
                    ...preferences,
                    hiddenViews: preferences.hiddenViews.filter((id) => id !== shown.id),
                  })
                }
              />
              {mine ? (
                <ToggleGroup
                  aria-label={gt`My issues`}
                  value={[preferences.view]}
                  onValueChange={(next) => {
                    const key = MY_ISSUES.find((entry) => entry === next[0]);
                    if (key !== undefined) pickView(key);
                  }}
                >
                  {MY_ISSUES.map((key) => (
                    <Toggle key={key} value={key}>
                      {viewNames[key]}
                    </Toggle>
                  ))}
                </ToggleGroup>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div ref={searchRef} className="min-w-40 flex-1 basis-40">
                <PullRequestSearchInput
                  value={text}
                  label={gt`Search Linear issues`}
                  placeholder={gt`Search issues`}
                  busy={false}
                  onChange={setText}
                  onSubmit={setText}
                />
              </div>
              <LinearIssueFilterBar
                workspace={workspace}
                conditions={preferences.conditions}
                onConditions={(conditions) => setPreferences({ ...preferences, conditions })}
              />
              {preferences.conditions.length > 0 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setPreferences({ ...preferences, conditions: [] })}
                >
                  <T>Clear filters</T>
                </Button>
              ) : null}
              <div className="ms-auto flex items-center gap-2">
                {customView === undefined ? null : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setPreferences({
                        ...withoutSavedView(preferences),
                        hiddenViews: [...preferences.hiddenViews, customView.id],
                      })
                    }
                  >
                    <EyeOffIcon aria-hidden />
                    <T>Hide view</T>
                  </Button>
                )}
                <LinearIssueDisplayMenu
                  grouping={display.grouping}
                  ordering={display.ordering}
                  completed={display.completed}
                  onChange={(patch) =>
                    // On a saved view, the change is kept apart, over the view's own display.
                    setPreferences(
                      customView === undefined
                        ? { ...preferences, ...patch }
                        : { ...preferences, viewDisplay: { ...preferences.viewDisplay, ...patch } },
                    )
                  }
                />
              </div>
            </div>
          </div>
          {viewConditions === null ? (
            listed.error === null ? (
              <Centered>
                <Spinner size="lg" tone="muted" />
              </Centered>
            ) : (
              <PullRequestsUnavailableState
                title={gt`Linear did not list this view`}
                error={listed.error}
              />
            )
          ) : issues.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>
                  {props.issues.length === 0 ? <T>No issues yet</T> : <T>No issues match</T>}
                </EmptyTitle>
                <EmptyDescription>
                  {props.issues.length === 0 ? (
                    <T>This workspace has no open issues.</T>
                  ) : (
                    <T>Remove a filter or pick another view to see the others.</T>
                  )}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div
              ref={listBoxRef}
              role="list"
              aria-label={gt`Linear issues`}
              className="flex min-h-0 flex-1 flex-col"
            >
              <LegendList<ListRow>
                ref={listRef}
                data={rows}
                keyExtractor={(row) => row.key}
                getItemType={(row) => row.kind}
                extraData={{ focusedId, selectedId: selected?.id, records, checkedIds, allowed }}
                renderItem={({ item: row }) =>
                  row.kind === "heading" ? (
                    <div role="listitem">
                      <h2 className="flex h-9 items-center gap-2 border-b bg-muted/40 px-4 text-sm font-medium">
                        <GroupHeading
                          group={row.group}
                          grouping={display.grouping}
                          workspace={workspace}
                          records={records}
                        />
                        <span className="tabular-nums text-muted-foreground">
                          {row.group.issues.length}
                        </span>
                      </h2>
                    </div>
                  ) : (
                    <LinearIssueRow
                      issue={row.issue}
                      records={records}
                      selected={selected?.id === row.issue.id}
                      focused={focusedId === row.issue.id}
                      compact={selected !== undefined}
                      onOpen={() => open(row.issue)}
                      onFocus={() => setFocusedId(row.issue.id)}
                      actions={allowed}
                      checked={checkedIds.has(row.issue.id)}
                      checking={checkedIds.size > 0}
                      onCheck={(range) => check(row.issue, range)}
                      onMenu={(anchor) =>
                        openMenu({
                          issueIds: actedOn(row.issue.id),
                          field: null,
                          anchor:
                            anchor instanceof Element ? anchor : pointAnchor(anchor.x, anchor.y),
                        })
                      }
                      onHover={(hovered) => {
                        if (hovered) hoveredRef.current = row.issue.id;
                        else if (hoveredRef.current === row.issue.id) hoveredRef.current = null;
                      }}
                    />
                  )
                }
                estimatedItemSize={40}
                drawDistance={400}
                className="min-h-0 flex-1 overflow-x-hidden overscroll-y-contain"
              />
            </div>
          )}
          {checked.length > 0 && allowed ? (
            <LinearSelectionBar
              count={checked.length}
              onAction={(field, anchor) => setMenu({ issueIds: checked, field, anchor })}
              onClear={clearChecked}
            />
          ) : null}
          {menu === null ? null : (
            <LinearIssueActionMenu
              state={menu}
              workspace={workspace}
              issues={props.issues}
              onClose={() => setMenu(null)}
              onChange={change}
            />
          )}
        </div>
        {props.selectedIssueId === undefined ? null : selected === undefined ? (
          <Centered>
            <Empty>
              <EmptyHeader>
                <EmptyTitle>
                  <T>Issue not found</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>It may have been archived. Pick another one from the list.</T>
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </Centered>
        ) : (
          <LinearIssueDetail
            key={selected.id}
            issue={selected}
            target={target}
            workspace={workspace}
          />
        )}
      </div>
    </div>
  );
}

function GroupHeading(props: {
  readonly group: LinearIssueGroup;
  readonly grouping: string;
  readonly workspace: LinearWorkspace;
  readonly records: LinearRecords;
}) {
  const gt = useGT();
  const names = useYunooIssueLabels();
  const { value } = props.group;
  const id = String(value);
  switch (props.grouping) {
    case "status": {
      const state = props.records.states.get(id);
      return state === undefined ? (
        <span>{id}</span>
      ) : (
        <>
          <LinearStatusIcon type={state.type} color={state.color} />
          {state.name}
        </>
      );
    }
    case "priority":
      return (
        <>
          <LinearPriorityIcon priority={Number(value)} />
          {names.priority[LINEAR_PRIORITY_LEVEL[Number(value)] ?? "none"]}
        </>
      );
    case "assignee":
      return (
        <span>{value === null ? gt`No assignee` : (props.records.users.get(id)?.name ?? id)}</span>
      );
    case "project":
      return (
        <span>
          {value === null ? gt`No project` : (props.records.projects.get(id)?.name ?? id)}
        </span>
      );
    case "label":
      return (
        <span>{value === null ? gt`No label` : (props.records.labels.get(id)?.name ?? id)}</span>
      );
    case "milestone": {
      const milestone = props.workspace.milestones.find((entry) => entry.id === id);
      return (
        <span>
          {value === null
            ? gt`No milestone`
            : milestone === undefined
              ? id
              : `${props.records.projects.get(milestone.projectId)?.name ?? ""} › ${milestone.name}`}
        </span>
      );
    }
    case "cycle": {
      const cycle = props.workspace.cycles.find((entry) => entry.id === id);
      return (
        <span>
          {value === null
            ? gt`No cycle`
            : (cycle?.name ?? (cycle === undefined ? id : gt`Cycle ${{ number: cycle.number }}`))}
        </span>
      );
    }
    default:
      return null;
  }
}

function WorkspacePicker(props: {
  readonly workspaces: ReadonlyArray<LinearWorkspaceEntry>;
  readonly current: LinearWorkspaceEntry;
  readonly onChange: (entry: LinearWorkspaceEntry) => void;
}) {
  const gt = useGT();
  const name = (entry: LinearWorkspaceEntry) => entry.organization?.name ?? gt`Linear workspace`;
  return (
    <Menu>
      <MenuTrigger
        aria-label={gt`Linear workspace: ${{ name: name(props.current) }}`}
        render={<Button variant="outline" size="sm" />}
      >
        <span className="truncate">{name(props.current)}</span>
        <ChevronDownIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuRadioGroup
          value={workspaceKey(props.current)}
          onValueChange={(next) => {
            const entry = props.workspaces.find((candidate) => workspaceKey(candidate) === next);
            if (entry !== undefined) props.onChange(entry);
          }}
        >
          {props.workspaces.map((entry) => (
            <MenuRadioItem key={workspaceKey(entry)} value={workspaceKey(entry)}>
              {name(entry)}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/**
 * The issue's detail, read through a Yunoo project whose binding reaches its workspace. Without
 * one, Linear itself shows it.
 */
function LinearIssueDetail(props: {
  readonly issue: LinearIssue;
  readonly target: LinearWorkspaceEntry;
  readonly workspace: LinearWorkspace;
}) {
  const { issue, target } = props;
  const projects = useProjects();
  const connections = useEnvironmentQueryData(
    issueTrackerEnvironment.connections({ environmentId: target.environmentId, input: {} }),
  );
  const team = props.workspace.teams.find((entry) => entry.id === issue.teamId);
  const projectId =
    connections === null || team === undefined
      ? null
      : linearDetailProject({
          accountId: target.accountId,
          teamKey: team.key,
          projectIds: projects
            .filter((project) => project.environmentId === target.environmentId)
            .map((project) => project.id),
          bindings: issueTrackerBindings(connections),
        });
  if (projectId === null || team === undefined) {
    return (
      <Centered>
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{issue.identifier}</EmptyTitle>
            <EmptyDescription>
              <T>Link a project to this Linear account in Settings to read its issues here.</T>
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              variant="outline"
              render={<a href={issue.url} target="_blank" rel="noreferrer" />}
            >
              <ExternalLinkIcon aria-hidden />
              <T>Open in Linear</T>
            </Button>
          </EmptyContent>
        </Empty>
      </Centered>
    );
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <IssueDetailPanel
        environmentId={target.environmentId}
        reference={{
          projectId,
          tracker: LINEAR_TRACKER,
          scope: team.key,
          key: issue.identifier,
        }}
      />
    </div>
  );
}
