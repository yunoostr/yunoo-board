import { act, useLayoutEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

interface Range {
  readonly start: number;
  readonly end: number;
}
interface NativeEvent {
  readonly nativeEvent: {
    readonly value: string;
    readonly selection: Range;
    readonly eventCount: number;
  };
}
interface NativeProps {
  readonly controlledDocumentJson: string;
  readonly onComposerChange: (event: NativeEvent) => void;
  readonly onComposerSelectionChange: (event: NativeEvent) => void;
}

const native = vi.hoisted(() => ({
  text: "",
  selection: { start: 0, end: 0 },
  eventCount: 0,
  props: null as NativeProps | null,
}));

// Mirrors the Android editor (YunooComposerEditorView.setControlledDocumentJson).
function NativeView(props: NativeProps) {
  useLayoutEffect(() => {
    native.props = props;
  });
  const { controlledDocumentJson } = props;
  useLayoutEffect(() => {
    const document = JSON.parse(controlledDocumentJson) as {
      value: string;
      mostRecentEventCount: number;
      isNativeEcho: boolean;
      selection: Range | null;
    };
    if (document.mostRecentEventCount < native.eventCount) return;
    if (document.isNativeEcho && native.text !== document.value) return;
    native.text = document.value;
    if (document.selection) native.selection = document.selection;
  }, [controlledDocumentJson]);
  return null;
}

vi.mock("expo", () => ({ requireNativeView: () => NativeView }));
vi.mock("expo-paste-input", () => ({
  TextInputWrapper: ({ children }: { readonly children: React.ReactNode }) => children,
}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  StyleSheet: { flatten: (style: unknown) => style },
}));
vi.mock("../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("../lib/nativeComposerTheme", () => ({ createNativeComposerTheme: () => ({}) }));
vi.mock("../lib/contextChipIconSource", () => ({ contextChipIconUri: () => "" }));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ fontFamilies: { regular: "System" } }),
}));

import { ComposerLinks } from "../features/links/composerLinks";
import { ComposerEditor } from "./YunooComposerEditor.native";

let root: Root;
let draft: { value: string };
let links: ComposerLinks;
let write: (value: string) => void;

function Host() {
  const [value, setValue] = useState(draft.value);
  write = (next) => {
    draft.value = next;
    setValue(next);
  };
  return (
    <ComposerEditor
      value={value}
      settleEdit={(edit) => links.edit(edit, { value: draft.value })}
      onChangeText={write}
      onSelectionChange={(selection) => links.select(selection)}
    />
  );
}

const open = async (value: string) => {
  Object.assign(native, { text: "", selection: { start: 0, end: 0 }, eventCount: 0 });
  draft = { value };
  links = new ComposerLinks({ addsSpaces: false });
  links.badgesOf(value);
  await act(async () => root.render(<Host key={value} />));
  expect(native.text).toBe(value);
};
const event = (): NativeEvent => {
  native.eventCount += 1;
  const { text: value, selection, eventCount } = native;
  return { nativeEvent: { value, selection, eventCount } };
};
const select = (start: number, end = start) =>
  act(async () => {
    native.selection = { start, end };
    native.props!.onComposerSelectionChange(event());
  });
/** Android closes the selection, writes, says so, then says where the caret is. */
const put = async (text: string) => {
  const { start, end } = native.selection;
  const expected = native.text.slice(0, start) + text + native.text.slice(end);
  if (start < end) await select(end);
  await act(async () => {
    native.text = expected;
    native.selection = { start: start + text.length, end: start + text.length };
    native.props!.onComposerChange(event());
    native.props!.onComposerSelectionChange(event());
  });
  expect([draft.value, native.text]).toEqual([expected, expected]);
};
const badges = () =>
  links.badgesOf(draft.value).map(({ start, end }) => draft.value.slice(start, end));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

const SITE = "https://pottery.example/kiln";

describe.each([
  ["https://github.com/acme/site/pull/74", "https://github.com/acme/site/pull/746"],
  ["https://pottery.example", "https://pottery.example/kiln"],
  ["https://linear.app/pottery/issue/ATL-1", "https://linear.app/pottery/issue/ATL-12/fire"],
  ["https://github.com/acme/site", "https://github.com/acme/site/pull/48"],
])("sends the text as it was written: %s, then %s", (first, longer) => {
  it("after a send", async () => {
    await open("");
    await put(first);
    await act(async () => write(""));
    native.selection = { start: 0, end: 0 };
    await put(longer);
    expect(badges()).toEqual([longer]);
  });

  it("over the first one, selected", async () => {
    await open("");
    await put(first);
    await select(0, first.length);
    await put(longer);
    await put(" ");
    expect(badges()).toEqual([longer]);
  });

  it("over the first one, selected in a draft that was put back", async () => {
    await open(first);
    expect(badges()).toEqual([first]);
    await select(0, first.length);
    await put(longer);
    await put(" ");
    expect(badges()).toEqual([longer]);
  });
});

it("sends the text as it was written against an address", async () => {
  await open("a word");
  await select(1);
  await put(SITE);
  await open("seeword");
  await select(3);
  await put(SITE);
  await open("word");
  await put(SITE);

  await open("");
  await put(SITE);
  await select(0);
  for (const key of "see") await put(key);
  await put(" ");
  expect(badges()).toEqual([SITE]);
  await select(draft.value.length);
  for (const key of "ok, then") await put(key);
});
