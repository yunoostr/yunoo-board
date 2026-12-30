import type { DesignElement } from "@yunoo/contracts";
import { DesignElementId } from "@yunoo/contracts";
import type { DesignPhoneCommand, DesignPhoneNews } from "@yunoo/shared/designPhone";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

interface WebViewProps {
  readonly ref: { current: { injectJavaScript: (script: string) => void } | null };
  readonly originWhitelist: ReadonlyArray<string>;
  readonly onShouldStartLoadWithRequest: (request: { url: string }) => boolean;
  readonly onContentProcessDidTerminate: () => void;
  readonly onMessage: (event: { nativeEvent: { data: string } }) => void;
}
const page = vi.hoisted(() => ({
  current: null as WebViewProps | null,
  mounted: 0,
  told: [] as Array<string>,
}));
vi.mock("react-native-webview", async () => {
  const { useEffect, useImperativeHandle } = await import("react");
  return {
    WebView: (props: WebViewProps) => {
      page.current = props;
      useImperativeHandle(props.ref, () => ({
        injectJavaScript: (script: string) => void page.told.push(script),
      }));
      useEffect(() => void page.mounted++, []);
      return null;
    },
  };
});
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "nonce" }));

import { type DesignMarks, type DesignPressed, DesignWebView } from "./DesignWebView";

const element = (id: string, version = 1): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: null,
  order: "a0",
  type: "page",
  version,
  props: {},
});
const drawing = (...elements: ReadonlyArray<DesignElement>) =>
  new Map(elements.map((each) => [each.id as string, each]));
const asset = "a".repeat(64);
const place = { pageId: null, screenId: null };

/** What the page was told since the last look. */
const told = () =>
  page.told.splice(0).map((script): DesignPhoneCommand => {
    const text = /^window\.YunooDesignView\?\.\((.*)\); true;$/s.exec(script)![1]!;
    return JSON.parse(JSON.parse(text));
  });
const say = (news: DesignPhoneNews) =>
  act(async () => page.current!.onMessage({ nativeEvent: { data: JSON.stringify(news) } }));

const host = document.createElement("div");
let root = createRoot(host);
const readFile = vi.fn<(asset: string) => Promise<string | null>>();
const onMissingFiles = vi.fn<(count: number) => void>();
const onFailed = vi.fn<() => void>();
const onPressed = vi.fn<(pressed: DesignPressed) => void>();
const show = (elements: ReturnType<typeof drawing>, canRead = true, marks?: DesignMarks) =>
  act(async () =>
    root.render(
      <DesignWebView
        elements={elements}
        place={place}
        marks={marks}
        onPressed={onPressed}
        readFile={readFile}
        canRead={canRead}
        onShown={() => {}}
        onMissingFiles={onMissingFiles}
        onFailed={onFailed}
      />,
    ),
  );
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(host);
  page.mounted = 0;
  page.told = [];
  vi.clearAllMocks();
});
afterEach(() => act(() => root.unmount()));

it("opens no address, neither here nor in the phone's browser", async () => {
  await show(drawing(element("a")));
  // An address that this list leaves out is handed to the phone's browser by the library.
  expect(page.current!.originWhitelist).toEqual(["*"]);
  const opens = (url: string) => page.current!.onShouldStartLoadWithRequest({ url });
  expect(opens("about:blank")).toBe(true);
  expect(["https://example.com", "tel:12", "file:///etc", "about:srcdoc"].some(opens)).toBe(false);
});

it("says what changed, and everything again to a page that the system started again", async () => {
  const [a, b] = [element("a"), element("b")];
  await show(drawing(a, b));
  expect(told()).toEqual([]);
  await say({ type: "started" });
  expect(told()).toMatchObject([
    { type: "show" },
    { type: "try", isTrying: false },
    { type: "drawing", isWhole: true, elements: [a, b] },
  ]);
  const next = drawing(a, element("b", 2));
  await show(next);
  expect(told()).toMatchObject([
    { type: "drawing", isWhole: false, elements: [{ id: "b", version: 2 }] },
  ]);
  await act(async () => page.current!.onContentProcessDidTerminate());
  expect(page.mounted).toBe(2);
  await say({ type: "started" });
  expect(told().at(-1)).toMatchObject({ isWhole: true, elements: [...next.values()] });
  // One that ends each time has too much to draw.
  await act(async () => page.current!.onContentProcessDidTerminate());
  await act(async () => page.current!.onContentProcessDidTerminate());
  expect(onFailed).toHaveBeenCalledOnce();
});

it("hands over the files that the page wants, once the server has them", async () => {
  const elements = drawing(element("a"));
  readFile.mockResolvedValueOnce(null);
  await show(elements, false);
  await say({ type: "started" });
  told();
  await say({ type: "wants", assets: [asset] });
  expect(onMissingFiles).toHaveBeenLastCalledWith(1);
  expect(told()).toEqual([]);
  readFile.mockResolvedValueOnce("AAAA");
  await show(elements, true);
  expect(told()).toEqual([{ type: "file", asset, part: 0, parts: 1, data: "AAAA" }]);
  expect(onMissingFiles).toHaveBeenLastCalledWith(0);
});

it("says what to outline once, and hears what was pressed", async () => {
  const elements = drawing(element("a"));
  const marks = { selectedId: "a", isWriting: false, pins: [] };
  await show(elements, true, marks);
  await say({ type: "started" });
  expect(told()).toContainEqual({ type: "marks", ...marks });
  await show(elements, true, { ...marks });
  expect(told()).toEqual([]);
  const pressed = { type: "pressed", elementId: "a", at: { x: 0, y: 1 }, pinId: null } as const;
  await say(pressed);
  expect(onPressed).toHaveBeenCalledWith(pressed);
});
