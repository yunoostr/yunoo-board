import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type ToolbarOptions = { readonly unstable_headerToolbarItems?: () => NativeStackHeaderItem[] };

const header = vi.hoisted(() => ({ options: {} as ToolbarOptions }));
const selectTab = vi.hoisted(() => vi.fn());

vi.mock("@react-navigation/native", () => ({ useRoute: () => ({ params: undefined }) }));
vi.mock("expo-glass-effect", () => ({ GlassContainer: () => null }));
vi.mock("gt-react-native", () => ({
  msg: () => String,
  useMessages: () => (message: string) => message,
}));
vi.mock("../../../native/StackHeader", () => ({
  NativeStackScreenOptions: (props: { readonly options: ToolbarOptions }) => {
    header.options = props.options;
    return null;
  },
  useScreenOptionsWriter: () => null,
}));
vi.mock("../../../components/ui/useControlTheme", () => ({
  useControlTheme: () => ({ colors: {} }),
}));
vi.mock("./navigation-tabs", () => ({
  NAVIGATION_TAB_ICONS: { bots: "bubble.left", inbox: "tray", more: "ellipsis" },
  WORKSPACE_TAB_LABELS: { bots: "Bots", inbox: "Inbox", more: "More" },
}));
vi.mock("./WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => ({ state: { selectedTab: "bots" } }),
}));
vi.mock("./useSelectWorkspaceTab", () => ({ useSelectWorkspaceTab: () => selectTab }));
vi.mock("./useSystemWorkspaceTabBar", () => ({ useSidebarWorkspaceTabs: () => "toolbar" }));

import { WorkspaceSectionToolbar } from "./WorkspaceSectionToolbar";

afterEach(() => vi.unstubAllGlobals());

it("puts the workspace tabs in the bar, as buttons it can show", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<WorkspaceSectionToolbar />));

  const items = header.options.unstable_headerToolbarItems?.() ?? [];
  expect(items).toMatchObject([
    { type: "button", accessibilityLabel: "Bots" },
    { type: "button", accessibilityLabel: "Inbox" },
    { type: "button", accessibilityLabel: "More" },
  ]);
  if (items[1]?.type !== "button") throw new Error("Expected the Inbox tab");
  items[1].onPress();
  expect(selectTab).toHaveBeenCalledWith("inbox");
  act(() => root.unmount());
});
