import { RegistryContext, useAtomMount, useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { createContext, use, useMemo, useState, type Dispatch, type ReactNode } from "react";

import {
  initialWorkspaceTabsState,
  workspaceTabsReducer,
  type WorkspaceSearchTab,
  type WorkspaceTab,
  type WorkspaceTabsAction,
  type WorkspaceTabsState,
} from "./workspace-tabs-state";

// The context carries no tab state, so its value survives tab switches. Every mounted tab reads it,
// and a value that changed per switch re-rendered all of them, hidden ones included.
export const WorkspaceTabsContext = createContext<{
  readonly stateAtom: Atom.Atom<WorkspaceTabsState>;
  readonly dispatch: Dispatch<WorkspaceTabsAction>;
  readonly isTabActive: (tab: WorkspaceTab) => boolean;
  readonly bottomClearance: number;
  readonly settingsOpen: boolean;
  readonly getScrollOffset: (tab: WorkspaceSearchTab) => number;
  readonly recordScrollOffset: (tab: WorkspaceSearchTab, offset: number) => void;
  /** Leaves search and returns the list to where it was when search began. */
  readonly cancelSearch: (tab: WorkspaceSearchTab) => void;
} | null>(null);

const noWorkspaceTabsAtom = Atom.make<WorkspaceTabsState | null>(null);

export function useWorkspaceTabControls() {
  return use(WorkspaceTabsContext);
}

/** Re-renders only when the selected value changes, unlike `useWorkspaceTabs`. */
export function useWorkspaceTabsSelector<A>(
  select: (state: WorkspaceTabsState) => A,
): A | undefined {
  const controls = use(WorkspaceTabsContext);
  return useAtomValue(controls?.stateAtom ?? noWorkspaceTabsAtom, (state) =>
    state === null ? undefined : select(state),
  );
}

/** The whole tab state. Re-renders on every tab change, so tab panes use the selector instead. */
export function useWorkspaceTabs() {
  const controls = use(WorkspaceTabsContext);
  const state = useWorkspaceTabsSelector((current) => current);
  return useMemo(() => (controls && state ? { ...controls, state } : null), [controls, state]);
}

// One model per provider. Handlers on frozen screens keep stale closures, so
// they read the current selection from the registry at call time.
function createWorkspaceTabsModel(selectedTab?: WorkspaceTab) {
  const stored = Atom.make(initialWorkspaceTabsState(selectedTab));
  const scrollOffsets: Record<WorkspaceSearchTab, number> = {
    bots: 0,
    inbox: 0,
    more: 0,
    pullRequests: 0,
    issues: 0,
    workflows: 0,
    settings: 0,
  };
  return {
    stored,
    getScrollOffset: (tab: WorkspaceSearchTab) => scrollOffsets[tab],
    recordScrollOffset: (tab: WorkspaceSearchTab, offset: number) => {
      scrollOffsets[tab] = offset;
    },
  };
}

export function WorkspaceTabsProvider(props: {
  readonly children: ReactNode;
  readonly settingsOpen?: boolean;
  readonly initialTab?: WorkspaceTab;
}) {
  const registry = use(RegistryContext);
  const [model] = useState(() => createWorkspaceTabsModel(props.initialTab));
  // Keeps the tab state alive without re-rendering this provider on each change.
  useAtomMount(model.stored);
  const dispatch = (action: WorkspaceTabsAction) => {
    registry.set(model.stored, workspaceTabsReducer(registry.get(model.stored), action));
  };
  const context = {
    stateAtom: model.stored,
    dispatch,
    isTabActive: (tab: WorkspaceTab) => registry.get(model.stored).selectedTab === tab,
    bottomClearance: 0,
    settingsOpen: props.settingsOpen ?? false,
    getScrollOffset: model.getScrollOffset,
    recordScrollOffset: model.recordScrollOffset,
    cancelSearch: (tab: WorkspaceSearchTab) => {
      model.recordScrollOffset(tab, registry.get(model.stored).tabs[tab].searchEntryOffset);
      dispatch({ type: "cancel", tab });
    },
  };
  return <WorkspaceTabsContext value={context}>{props.children}</WorkspaceTabsContext>;
}
