import { msg } from "gt-react-native";
import {
  NAVIGATION_TAB_LABELS,
  type NavigationTab,
  type WorkspaceTab,
} from "./navigation-tab-order";
import type { AppSymbolName } from "../../../components/ui/AppSymbol";

/** The title of the page a workspace tab shows. */
export const WORKSPACE_TAB_LABELS = {
  ...NAVIGATION_TAB_LABELS,
  pullRequests: msg({ context: "screen title, list of pull requests" })`Pull requests`,
  issues: msg({ context: "screen title, list of issues" })`Issues`,
  workflows: msg({ context: "navigation tab, durable workflow runs" })`Workflows`,
} as const satisfies Readonly<Record<WorkspaceTab, unknown>>;

export const NAVIGATION_TAB_ICONS = {
  bots: "text.bubble",
  inbox: "tray",
  more: "square.grid.2x2",
} as const satisfies Readonly<Record<NavigationTab, AppSymbolName>>;
