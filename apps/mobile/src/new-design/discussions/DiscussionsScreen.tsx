import { useNavigation } from "@react-navigation/native";
import { spaceKey, spaceRefOf } from "@yunoo/client-runtime/state/open-space";
import {
  enterThreadSelection,
  exitThreadSelection,
  IDLE_THREAD_SELECTION,
  type ThreadSelectionState,
} from "@yunoo/client-runtime/state/thread-selection";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { useBotsProjectFilter } from "../../features/bots/useBotsProjectFilter";
import { buildHomeListFilterMenuItems } from "../../features/home/home-list-filter-menu";
import { runWhenHomeCovered, useHomeRouteVisible } from "../../features/home/home-route-visibility";
import { useThreadSearchHistory } from "../../features/home/useThreadSearchHistory";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../../features/layout/workspace/WorkspaceTabsContext";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import { workspaceListFilterIcon } from "../../features/layout/workspace/WorkspaceListHeader.types";
import { openSettings } from "../../features/settings/settings-navigation";
import { useSpaceView } from "../../state/spaces";
import { useThreadListOnScreen } from "../../state/threads";
import { useWorkspaceConnectionState } from "../../state/workspace";
import { FrameColumn } from "../frame/FrameColumn";
import type { FrameHeaderItem } from "../frame/header-items";
import { RootHeader } from "../frame/RootHeader";
import { useFrameSearchField } from "../frame/useFrameSearchField";
import { useSpaceHeaderItems } from "./discussions-space";
import { DiscussionsList } from "./DiscussionsList";

/** The first page of the app: the bots as the contacts of a messenger. */
export function DiscussionsScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  // Stops rebuilding the list, which moves while bots write, under the chat that covers it.
  const visible = useHomeRouteVisible();
  useThreadListOnScreen(visible);
  const { hasConnections } = useWorkspaceConnectionState();
  const { open } = useSpaceView();
  const environmentId = open?.environmentId ?? null;
  const projectFilter = useBotsProjectFilter(environmentId);

  const workspace = useWorkspaceTabControls()!;
  const query = useWorkspaceTabsSelector((state) => state.tabs.bots.query) ?? "";
  const setQuery = (text: string) =>
    workspace.dispatch({ type: "query", query: text, tab: "bots" });
  // A past search opens the field, which shows as long as it has text.
  const history = useThreadSearchHistory(setQuery, () => setQuery(""));
  const placeholder = gt({ context: "search field placeholder" })`Search`;
  const label = gt`Search bots and threads`;
  const search = useFrameSearchField({
    tab: "bots",
    value: query,
    onChangeText: setQuery,
    placeholder,
    accessibilityLabel: label,
    onSettle: history.remember,
  });
  const openThread = (params: ReactNavigation.RootParamList["Thread"]) => {
    history.remember(query);
    if (query !== "") runWhenHomeCovered(() => workspace.cancelSearch("bots"));
    selectDetail({ name: "Thread", params });
  };

  const [selection, setSelection] = useState<ThreadSelectionState>(IDLE_THREAD_SELECTION);
  const [hasThreads, setHasThreads] = useState(false);
  // A new scope, project or search starts the selection over, as does covering the list.
  const scopeKey = `${open === null ? "all" : spaceKey(spaceRefOf(open))}:${projectFilter.selectedKey ?? "all"}:${query.trim()}`;
  const [lastScopeKey, setLastScopeKey] = useState(scopeKey);
  if (lastScopeKey !== scopeKey) setLastScopeKey(scopeKey);
  const shownSelection =
    (lastScopeKey !== scopeKey || !visible) && selection.active ? exitThreadSelection() : selection;
  if (shownSelection !== selection) setSelection(shownSelection);

  const filterItems: ReadonlyArray<FrameHeaderItem> = hasConnections
    ? [
        {
          kind: "menu",
          key: "filter",
          label: gt`Filter threads`,
          icon: {
            type: "symbol",
            name: workspaceListFilterIcon(projectFilter.selectedKey !== null),
          },
          items: [
            ...buildHomeListFilterMenuItems(
              {
                projects: projectFilter.choices,
                selectedProjectKey: projectFilter.selectedKey,
                onProjectChange: projectFilter.setProjectKey,
                ...(hasThreads && !shownSelection.active
                  ? { onSelectThreads: () => setSelection(enterThreadSelection()) }
                  : {}),
              },
              m,
            ),
            ...(history.menu
              ? [{ id: "search-history", title: history.menu.title, items: history.menu.items }]
              : []),
          ],
        },
      ]
    : [];
  const spaceItems = useSpaceHeaderItems();
  return (
    <>
      <RootHeader
        title={gt({ context: "screen title, list of conversations with bots" })`Chats`}
        onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
        search={search}
        items={search.open ? filterItems : spaceItems}
      />
      <FrameColumn aboveBottomBar>
        <DiscussionsList
          visible={visible}
          query={query}
          search={{
            open: search.open,
            label,
            placeholder,
            items: filterItems,
            onOpen: search.onOpen,
          }}
          projectFilter={projectFilter}
          selection={shownSelection}
          onSelectionChange={setSelection}
          onHasThreadsChange={setHasThreads}
          onOpenThread={openThread}
        />
      </FrameColumn>
    </>
  );
}
