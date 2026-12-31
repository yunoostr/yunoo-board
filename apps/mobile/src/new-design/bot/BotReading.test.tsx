import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { BotReadingText } from "./BotReading";

const Box = vi.hoisted(() => (props: { readonly children?: ReactNode }) => props.children);
const app = vi.hoisted(() => ({
  botProjects: [] as ReadonlyArray<string>,
  projects: [] as ReadonlyArray<object>,
  openInApp: vi.fn(),
  openWebLink: vi.fn(),
}));

vi.mock("react-native", () => ({ View: Box }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => null }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: () => null }));
vi.mock("../../features/files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: { fontSize: 17, lineHeight: 24 } }),
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({}),
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: (props: {
    readonly markdown: string;
    readonly onLinkPress: (href: string) => void;
  }) => <button onClick={() => props.onLinkPress(props.markdown)}>link</button>,
}));
vi.mock("../../native/useOpenPullRequest", () => ({
  useOpenPullRequest:
    (options?: { readonly context: { readonly projectId: string } }) => (url: string) =>
      options === undefined ? app.openWebLink(url) : app.openInApp(options.context),
}));
vi.mock("../../state/bot-directory", () => ({
  useBotLookup: () => ({ status: "found", entry: { bot: { projects: app.botProjects } } }),
}));
vi.mock("../../state/entities", () => ({ useProjects: () => app.projects }));
vi.mock("../colors", () => ({ getNewDesignColors: () => ({}) }));
vi.mock("../NdEmptyState", () => ({ NdEmptyState: () => null }));
vi.mock("../NdText", () => ({ useNewDesignTextStyle: () => ({}) }));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
});

it.each([
  { bot: "a new bot, without a project", botProjects: [], projectId: "shop" },
  { bot: "a bot with its own project", botProjects: ["site"], projectId: "site" },
])("opens a pull request in the app for $bot", ({ botProjects, projectId }) => {
  app.botProjects = botProjects;
  app.projects = [
    { environmentId: "bakery", id: "ovens" },
    { environmentId: "studio", id: "shop" },
    { environmentId: "studio", id: "site" },
  ];
  const page = document.createElement("div");
  const root = createRoot(page);
  const url = "https://github.com/atelier/shop/pull/12";
  act(() =>
    root.render(
      <BotReadingText params={{ environmentId: "studio", botId: "felix" }}>{url}</BotReadingText>,
    ),
  );
  act(() => page.querySelector("button")!.click());
  expect(app.openInApp).toHaveBeenCalledExactlyOnceWith({ environmentId: "studio", projectId });
  expect(app.openWebLink).not.toHaveBeenCalled();
  act(() => root.unmount());
});
