import { RegistryContext } from "@effect/atom-react";
import {
  act,
  createRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type Ref,
} from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

interface NativeEvent {
  readonly value: string;
  readonly selection: { readonly start: number; readonly end: number };
  readonly eventCount: number;
  readonly resetGeneration: number;
}

interface NativeProps {
  readonly ref?: Ref<unknown>;
  readonly controlledDocumentJson: string;
  readonly onComposerChange: (event: { readonly nativeEvent: NativeEvent }) => void;
  readonly onComposerSelectionChange: (event: { readonly nativeEvent: NativeEvent }) => void;
}

// Mirrors the iOS editor's revision and reset bookkeeping (YunooComposerEditorView.setControlledDocumentJson).
const native = vi.hoisted(() => ({
  text: "",
  eventCount: 0,
  resetGeneration: 0,
  pasteEventCount: 0,
  mounts: 0,
  props: null as NativeProps | null,
  deliver: null as ((event: NativeEvent) => void) | null,
}));

function NativeView({ ref, ...props }: NativeProps) {
  const propsRef = useRef(props);
  useLayoutEffect(() => {
    Object.assign(native, { text: "", eventCount: 0, resetGeneration: 0, pasteEventCount: 0 });
    native.mounts += 1;
  }, []);
  useImperativeHandle(ref, () => ({
    readState: async () => ({
      value: native.text,
      selection: { start: native.text.length, end: native.text.length },
      eventCount: native.eventCount,
      resetGeneration: native.resetGeneration,
      pasteEventCount: native.pasteEventCount,
    }),
  }));
  useLayoutEffect(() => {
    propsRef.current = props;
    native.props = props;
    native.deliver = (event) => propsRef.current.onComposerChange({ nativeEvent: event });
  });
  const { controlledDocumentJson } = props;
  useLayoutEffect(() => {
    const document = JSON.parse(controlledDocumentJson) as {
      value: string;
      mostRecentEventCount: number;
      resetGeneration?: number;
    };
    const resetGeneration = document.resetGeneration ?? 0;
    const isReset = resetGeneration > native.resetGeneration;
    if (!isReset && document.mostRecentEventCount < native.eventCount) return;
    if (isReset) {
      native.resetGeneration = resetGeneration;
      native.eventCount = document.mostRecentEventCount;
    }
    native.text = document.value;
  }, [controlledDocumentJson]);
  return null;
}

/** The chips of the text the native editor has. */
function controlledTokens() {
  const { controlledDocumentJson } = native.props!;
  const document = JSON.parse(controlledDocumentJson) as { readonly tokensJson: string };
  return document.tokensJson;
}

// A native edit whose event has not reached JS yet.
function pend(value: string): NativeEvent {
  native.eventCount += 1;
  native.text = value;
  return {
    value,
    selection: { start: value.length, end: value.length },
    eventCount: native.eventCount,
    resetGeneration: native.resetGeneration,
  };
}

function emit(value: string, resetGeneration = native.resetGeneration) {
  native.eventCount += 1;
  native.text = value;
  native.props!.onComposerChange({
    nativeEvent: {
      value,
      selection: { start: value.length, end: value.length },
      eventCount: native.eventCount,
      resetGeneration,
    },
  });
}

const moveTo = (start: number, end = start) =>
  act(async () => {
    native.eventCount += 1;
    native.props!.onComposerSelectionChange({
      nativeEvent: {
        value: native.text,
        selection: { start, end },
        eventCount: native.eventCount,
        resetGeneration: native.resetGeneration,
      },
    });
  });

vi.mock("expo", () => ({ requireNativeView: () => NativeView }));
// Vite resolves the platform-neutral module; the race lives in the iOS editor.
vi.mock("../native/YunooComposerEditor", () => import("../native/YunooComposerEditor.ios"));
vi.mock("react-native", () => ({ StyleSheet: { flatten: (style: unknown) => style } }));
vi.mock("expo-file-system", () => ({
  Directory: class {
    create() {}
  },
  File: class {
    exists = false;
    write() {}
  },
  Paths: { document: { uri: "file:///documents" } },
}));
vi.mock("./ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("./ui/AppText", () => ({ AppText: ({ children }: { children?: ReactNode }) => children }));
vi.mock("./ComposerContextSheet", () => ({ ComposerContextSheet: () => null }));
vi.mock("./AssistantCitationSheet", () => ({ AssistantCitationSheet: () => null }));
vi.mock("../features/links/LinkBadgeSheet", () => ({ LinkBadgeSheet: () => null }));
// The rules are the real ones; how a badge is named and drawn has its own test.
vi.mock("../features/links/useComposerLinks", async () => {
  const { ComposerLinks } = await import("../features/links/composerLinks");
  const { useState } = await import("react");
  return {
    useComposerLinks: ({ value }: { readonly value: string }) => {
      const [links] = useState(() => new ComposerLinks({ addsSpaces: true }));
      const tokens = links.badgesOf(value).map(({ start, end }) => ({
        type: "context",
        source: value.slice(start, end),
        start,
        end,
      }));
      return {
        tokens,
        edit: (edit: DraftEdit, shown: ShownDraft) => links.edit(edit, shown),
        onSelection: (selection: TextRange) => links.select(selection),
        press: () => false,
      };
    },
  };
});
vi.mock("../features/threads/useOpenThreadLink", () => ({ useOpenThreadLink: () => vi.fn() }));
vi.mock("../state/peerLinks", () => ({ useLinkedEnvironments: () => [] }));
vi.mock("../state/model-mentions", () => ({ useModelMentions: () => [] }));
vi.mock("../state/preferences", async () => {
  const { Atom } = await import("effect/reactivity");
  return { mobilePreferencesAtom: Atom.make({ _tag: "Initial" }) };
});
vi.mock("../lib/composerContextClipboard", () => ({ importComposerContextClipboard: vi.fn() }));
vi.mock("../lib/useUniwindTheme", () => ({
  useUniwindTheme: () => ({
    "--color-screen": "#ffffff",
    "--color-user-bubble": "#ffffff",
    "--color-thread-canvas": "#ffffff",
    "--color-composer-surface": "#ffffff",
  }),
}));
vi.mock("../lib/nativeComposerTheme", () => ({ createNativeComposerTheme: () => ({}) }));
vi.mock("../lib/contextChipIconSource", () => ({ contextChipIconUri: () => "" }));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ fontFamilies: { regular: "System" } }),
}));
vi.mock("../features/settings/appearance/useScaledTextRole", () => ({
  useComposerTextRole: () => ({ fontSize: 16, lineHeight: 22 }),
}));
vi.mock("../lib/uuid", () => ({ uuidv4: () => "uuid", randomHex: () => "0000" }));
vi.mock("../state/assets", () => ({ assetEnvironment: {} }));
vi.mock("../state/attachments", () => ({ attachmentEnvironment: {} }));
vi.mock("../state/session", () => ({ environmentSession: {} }));
vi.mock("@yunoo/client-runtime/state/runtime", () => ({
  createEnvironmentRpcCommand: () => Symbol("rpc-command"),
  settlePromise: vi.fn(),
  squashAtomCommandFailure: vi.fn(),
}));
import { appAtomRegistry } from "../state/atom-registry";
import {
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  setComposerDraftText,
  useComposerDraft,
} from "../state/use-composer-drafts";
import type { DraftEdit, ShownDraft, TextRange } from "../features/links/composerLinks";
import { ComposerEditor } from "./ComposerEditor";
import type { ComposerEditorHandle } from "../native/YunooComposerEditor.types";

const DRAFT_KEY = "environment:thread";

function ThreadComposer({
  draftKey = DRAFT_KEY,
  editorRef,
}: {
  draftKey?: string;
  editorRef?: Ref<ComposerEditorHandle>;
}) {
  const draft = useComposerDraft(draftKey);
  return (
    <ComposerEditor
      ref={editorRef}
      draftKey={draftKey}
      value={draft.text}
      onChangeText={(text) => setComposerDraftText(draftKey, text)}
    />
  );
}

it("keeps a sent draft cleared when an autocorrection lands in the same batch as the send", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(native, { text: "", eventCount: 0, resetGeneration: 0, props: null });
  const root = createRoot(document.createElement("div"));
  await using _root = { [Symbol.asyncDispose]: async () => act(() => root.unmount()) };
  await act(async () =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <ThreadComposer />
      </RegistryContext.Provider>,
    ),
  );

  await act(async () => emit("Hello wrold"));
  expect(getComposerDraftSnapshot(DRAFT_KEY).text).toBe("Hello wrold");

  // Send clears the draft; iOS commits the pending autocorrection as the keyboard dismisses.
  await act(async () => {
    clearComposerDraftContent(DRAFT_KEY);
    emit("Hello world");
  });
  expect(getComposerDraftSnapshot(DRAFT_KEY).text).toBe("");
  expect(native.text).toBe("");

  await act(async () => emit("n"));
  expect(getComposerDraftSnapshot(DRAFT_KEY).text).toBe("n");
  expect(native.text).toBe("n");
});

it("keeps a pending event from the previous native editor out of the selected draft", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const first = "switch-draft:first";
  const second = "switch-draft:second";
  setComposerDraftText(first, "Draft A");
  setComposerDraftText(second, "Draft B");
  const root = createRoot(document.createElement("div"));
  await using _root = { [Symbol.asyncDispose]: async () => act(() => root.unmount()) };
  const renderDraft = (draftKey: string) =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <ThreadComposer draftKey={draftKey} />
      </RegistryContext.Provider>,
    );
  await act(async () => renderDraft(first));
  const deliverPendingEvent = native.deliver!;
  const pending = { eventCount: native.eventCount + 1, resetGeneration: native.resetGeneration };
  const mounts = native.mounts;
  await act(async () => renderDraft(second));
  // Remounting the native view would drop the keyboard mid-edit.
  expect(native.mounts).toBe(mounts);
  await act(async () =>
    deliverPendingEvent({
      value: "Draft A corrected",
      selection: { start: 17, end: 17 },
      ...pending,
    }),
  );
  expect(getComposerDraftSnapshot(second).text).toBe("Draft B");
  expect(native.text).toBe("Draft B");
});

async function renderFlushableComposer() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const editor = createRef<ComposerEditorHandle>();
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <ThreadComposer editorRef={editor} />
      </RegistryContext.Provider>,
    ),
  );
  return {
    editor,
    [Symbol.asyncDispose]: async () => act(() => root.unmount()),
  };
}

it("sends the autocorrection the Send tap accepted, and its late event cannot refill the draft", async () => {
  await using screen = await renderFlushableComposer();
  await act(async () => emit("Hello wrold"));
  const lateCorrection = pend("Hello world");

  await act(async () => screen.editor.current!.flushPendingInput());
  expect(getComposerDraftSnapshot(DRAFT_KEY).text).toBe("Hello world");

  await act(async () => {
    clearComposerDraftContent(DRAFT_KEY);
    native.deliver!(lateCorrection);
  });
  expect(getComposerDraftSnapshot(DRAFT_KEY).text).toBe("");
});

const TICKET = "https://linear.app/acme/issue/ENG-12/prepare-the-oven?a=1&b=%20#c";

it("sends the bot a pasted address to the letter, and draws it as a badge", async () => {
  await using _screen = await renderFlushableComposer();
  await act(async () => emit(`see ${TICKET}`));
  expect(getComposerDraftSnapshot(DRAFT_KEY).text).toBe(`see ${TICKET}`);
  expect(native.text).toBe(`see ${TICKET}`);
  expect(JSON.parse(controlledTokens())).toEqual([
    { type: "context", source: TICKET, start: 4, end: 4 + TICKET.length },
  ]);
  await act(async () => clearComposerDraftContent(DRAFT_KEY));
});

it("gives the native editor the space that keeps a badge's address whole, each time", async () => {
  await using _screen = await renderFlushableComposer();
  await act(async () => emit(TICKET));
  const type = (value: string, caret = value.length) =>
    act(async () => {
      native.eventCount += 1;
      native.text = value;
      native.deliver!({
        value,
        selection: { start: caret, end: caret },
        eventCount: native.eventCount,
        resetGeneration: native.resetGeneration,
      });
    });
  await type(`${TICKET}a`);
  expect(getComposerDraftSnapshot(DRAFT_KEY).text).toBe(`${TICKET} a`);
  expect(native.text).toBe(`${TICKET} a`);
  // Deleting the space asks for the text the editor had before.
  await moveTo(TICKET.length + 1);
  await type(`${TICKET}a`, TICKET.length);
  expect(getComposerDraftSnapshot(DRAFT_KEY).text).toBe(`${TICKET} a`);
  expect(native.text).toBe(`${TICKET} a`);
  await act(async () => clearComposerDraftContent(DRAFT_KEY));
});

const PULL = "https://github.com/acme/site/pull/74";

it("sends a longer address whole after a sent one that begins as it does", async () => {
  await using _screen = await renderFlushableComposer();
  await act(async () => emit(PULL));
  await act(async () => clearComposerDraftContent(DRAFT_KEY));
  expect(native.text).toBe("");
  await act(async () => emit(`${PULL}6`));
  expect(getComposerDraftSnapshot(DRAFT_KEY).text).toBe(`${PULL}6`);
  expect(native.text).toBe(`${PULL}6`);
  await act(async () => clearComposerDraftContent(DRAFT_KEY));
});

it("sends a longer address whole when it is pasted over a selected one", async () => {
  await using _screen = await renderFlushableComposer();
  await act(async () => emit(PULL));
  await moveTo(0, PULL.length);
  await act(async () => emit(`${PULL}6`));
  expect(getComposerDraftSnapshot(DRAFT_KEY).text).toBe(`${PULL}6`);
  expect(native.text).toBe(`${PULL}6`);
  await act(async () => clearComposerDraftContent(DRAFT_KEY));
});
