import type { PullRequestListState } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";

import { cn } from "../../../lib/utils";
import { workspaceAreaProps } from "../../../lib/workspaceFocus";
import { FIND_BLOCKER_SELECTOR } from "../../pullRequest/PullRequestsColumn";
import { RefreshIcon } from "../../ui/refresh-icon";
import { FRAME_PANEL_CLASS, FrameList, FrameTools, FrameTopRow } from "../appFrameSlots";
import { RowTab, TabRow } from "../TabRow";
import { ListSearch, ListTool, type ListSearchHandle } from "./ListTools";

/** The pull requests page in the new frame: its places, its tabs, its tools and the list. */
export function NewPullRequestsColumn({
  places,
  state,
  openCount,
  onState,
  searchValue,
  searchInput,
  filtersMenu,
  savedViewsMenu,
  refreshing,
  onRefresh,
  panelControls,
  maximizedAway,
  listBody,
  scrollRef,
}: {
  readonly places: ReactNode;
  readonly state: PullRequestListState;
  /** Left out while it is not known. */
  readonly openCount: string | undefined;
  readonly onState: (state: PullRequestListState) => void;
  readonly searchValue: string;
  readonly searchInput: ReactNode;
  readonly filtersMenu: ReactNode;
  readonly savedViewsMenu: ReactNode;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly panelControls: ReactNode;
  readonly maximizedAway: boolean;
  readonly listBody: ReactNode;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const gt = useGT();
  const searchRef = useRef<ListSearchHandle>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- window keydown listener opens the search on Cmd/Ctrl+F, as the current page does
  useEffect(() => {
    if (maximizedAway) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key.toLowerCase() !== "f" || !(event.metaKey || event.ctrlKey)) return;
      if (event.altKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest(FIND_BLOCKER_SELECTOR)) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [maximizedAway]);
  return (
    <div
      {...workspaceAreaProps("pull-requests", 1, gt`Pull requests`)}
      inert={maximizedAway}
      className={cn(
        "flex min-h-0 min-w-0 flex-col",
        maximizedAway ? "w-0 flex-none overflow-hidden" : cn("flex-1", FRAME_PANEL_CLASS),
      )}
    >
      <FrameList title={gt`Pull requests`}>{places}</FrameList>
      <FrameTopRow>
        <TabRow
          label={gt({ context: "pull request filter" })`State`}
          value={state}
          onValueChange={onState}
        >
          <RowTab value="all">{gt({ context: "pull request filter" })`All`}</RowTab>
          <RowTab value="open" count={openCount}>
            {gt({ context: "pull requests that are open" })`Open`}
          </RowTab>
          <RowTab value="merged">{gt({
            context: "pull requests that were merged",
          })`Merged`}</RowTab>
          {/* Closed without a merge is a filter, and a tab only while it is the one chosen. */}
          {state === "closed" ? (
            <RowTab value="closed">{gt({
              context: "pull requests closed without a merge",
            })`Closed`}</RowTab>
          ) : null}
        </TabRow>
      </FrameTopRow>
      <FrameTools>
        <div className="flex h-full items-center gap-1" data-workspace-titlebar-controls>
          {maximizedAway ? null : (
            <>
              <ListSearch ref={searchRef} label={gt`Search pull requests`} value={searchValue}>
                {searchInput}
              </ListSearch>
              {filtersMenu}
              {savedViewsMenu}
              <ListTool label={gt`Refresh pull requests`} onClick={onRefresh} disabled={refreshing}>
                <RefreshIcon refreshing={refreshing} />
              </ListTool>
            </>
          )}
          {panelControls}
        </div>
      </FrameTools>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {listBody}
      </div>
    </div>
  );
}
