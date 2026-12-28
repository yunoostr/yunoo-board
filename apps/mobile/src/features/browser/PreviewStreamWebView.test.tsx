import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@yunoo/contracts";

import type { PreviewStreamMessage } from "./preview-stream-document";

interface WebViewProps {
  readonly onMessage: (event: { nativeEvent: { data: string } }) => void;
}

const { Children, webViews, stream } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  webViews: { mounted: 0, current: null as WebViewProps | null },
  stream: { access: {}, refresh: vi.fn() },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Pressable: Children,
  TextInput: () => null,
  View: Children,
}));
vi.mock("react-native-webview", async () => {
  const { useEffect } = await import("react");
  return {
    WebView: (props: WebViewProps) => {
      webViews.current = props;
      useEffect(() => {
        webViews.mounted++;
        return () => {
          webViews.current = null;
        };
      }, []);
      return null;
    },
  };
});
vi.mock("@legendapp/list/react-native", () => ({ LegendList: () => null }));
vi.mock("expo-clipboard", () => ({}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; onPress: () => void }) => (
    <button onClick={props.onPress}>{props.label}</button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/ListChoiceRow", () => ({ ListChoiceRow: () => null }));
vi.mock("../../components/ui/Sheet", () => ({ Sheet: Children }));
vi.mock("../../components/PdfPreview", () => ({ PdfPreview: () => null }));
vi.mock("../../lib/attachmentDownload", () => ({ downloadAndShareAttachment: vi.fn() }));
vi.mock("../../lib/composerImages", () => ({ removeDocumentPickerCacheFiles: vi.fn() }));
vi.mock("../../lib/foreground-handoff", () => ({ beginForegroundHandoff: vi.fn() }));
vi.mock("../../state/preview", () => ({
  usePreviewStreamAccess: () => ({
    access: stream.access,
    error: null,
    refresh: stream.refresh,
    retryAfter: vi.fn(),
  }),
}));

import { PreviewStreamWebView } from "./PreviewStreamWebView";

const host = document.createElement("div");
let root = createRoot(host);
let logged: ReturnType<typeof vi.spyOn>;
const render = () =>
  act(() =>
    root.render(
      <PreviewStreamWebView
        environmentId={EnvironmentId.make("environment")}
        threadId="thread"
        tabId="tab"
        interactive
        background="#ffffff"
      />,
    ),
  );
const post = (message: PreviewStreamMessage) =>
  act(() => webViews.current?.onMessage({ nativeEvent: { data: JSON.stringify(message) } }));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(host);
  webViews.mounted = 0;
  stream.access = {};
  stream.refresh.mockClear();
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  act(() => root.unmount());
  logged.mockRestore();
});

it("keeps the page on screen after an error the viewer survives, and logs the reason", () => {
  render();
  post({ type: "status", status: "streaming" });
  post({ type: "failure", fatal: false, reason: "TypeError: at wss://host.test/ws?ticket=1" });
  // The same failure again, as with a frame that never decodes, is not logged again.
  post({ type: "failure", fatal: false, reason: "TypeError: at wss://host.test/ws?ticket=1" });
  expect(host.textContent).not.toContain("Reconnect");
  expect(webViews.mounted).toBe(1);
  expect(logged).toHaveBeenCalledExactlyOnceWith(
    "[browser-viewer]",
    "error:",
    "TypeError: at <url>",
  );
});

it("says what to do when the viewer cannot start, and Reconnect starts a new one", () => {
  render();
  post({ type: "failure", fatal: true, reason: "ReferenceError: Viewer is not defined" });
  expect(host.textContent).toContain("This app could not start the browser viewer.");
  expect(host.textContent).toContain("update the app");

  act(() => host.querySelector("button")?.click());
  // The failed viewer is gone before fresh access arrives, so nothing of it can come back.
  expect(webViews.current).toBeNull();
  expect(host.textContent).toBe("Connecting to browser...");
  expect(stream.refresh).toHaveBeenCalledOnce();

  stream.access = {};
  render();
  expect(webViews.mounted).toBe(2);
  post({ type: "status", status: "streaming" });
  expect(host.textContent).not.toContain("could not start");
});
