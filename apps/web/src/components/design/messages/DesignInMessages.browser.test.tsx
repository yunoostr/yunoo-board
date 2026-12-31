import {
  type DesignElement,
  DesignElementId,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@yunoo/contracts";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { AsyncResult } from "effect/reactivity";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { RemoveContextChipContext } from "~/components/composerContextActions";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "~/components/ComposerPromptEditorTiptap";
import { toastManager } from "~/components/ui/toast";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { designElementContextReference } from "~/lib/composerContextRecords";
import { formatInlineContextReference } from "~/lib/composerContextReferences";
import { useRightPanelStore } from "~/rightPanelStore";
import { render } from "../../../../test/render";
import { DesignEditor } from "../DesignEditor";
import { ComposerDesignElementChip, SentDesignElementChip } from "./DesignElementChip";
import { openDesignAt } from "../mini/openDesign";
import { designElementRecord } from "@yunoo/client-runtime/state/design-comments";

type Elements = ReadonlyMap<string, DesignElement>;
const server = vi.hoisted(() => ({ elements: null as unknown }));
vi.mock("~/state/entities", async (original) => ({
  ...(await original<object>()),
  useServerConfigs: () => ({
    get: () => ({
      environment: { capabilities: { design: true, designInMessages: true } },
      settings: { designEnabled: true },
    }),
  }),
}));
vi.mock("~/state/query", async (original) => ({
  ...(await original<object>()),
  useEnvironmentQuerySelector: (_: unknown, select: (result: unknown) => unknown) =>
    select(AsyncResult.success({ format: 1, revision: 1, elements: server.elements })),
}));

const element = (
  name: string,
  type: string,
  parent: string | null,
  props: DesignElement["props"] = {},
): DesignElement => ({
  id: DesignElementId.make(name),
  parentId: parent === null ? null : DesignElementId.make(parent),
  order: name === "far" || name === "second" ? "a1" : "a0",
  type,
  version: 3,
  props: { name, y: 0, width: 200, height: 200, ...props },
});
const all = (...left: ReadonlyArray<string>): Elements =>
  new Map(
    [
      element("first", "page", null),
      element("second", "page", null),
      element("home", "frame", "first", { x: 0, preset: "phone" }),
      element("cart", "frame", "first", { x: 300 }),
      element("far", "frame", "second", { x: 9000 }),
    ]
      .filter(({ id }) => !left.includes(id))
      .map((each) => [each.id as string, each]),
  );

const design = { type: "project", projectId: ProjectId.make("shop") } as const;
let threads = 0;
interface Given {
  /** What the server has. */
  readonly saved?: Elements;
  /** What the canvas shows, when a change is still on its way. */
  readonly shown?: Elements;
  readonly isLooking?: boolean;
  readonly canPointAt?: boolean;
  /** Another message than the thread's, as one of the queue that is edited. */
  readonly draft?: DraftId;
  readonly width?: number;
}
const open = async (first: Given = {}) => {
  await page.viewport(1280, 720);
  threads += 1;
  const environmentId = EnvironmentId.make(`here-${threads}`);
  const threadId = ThreadId.make(`thread-${threads}`);
  const threadRef = scopeThreadRef(environmentId, threadId);
  const onLeave = vi.fn();
  const view = ({
    saved = all(),
    shown = saved,
    isLooking = false,
    canPointAt = true,
    draft,
    width = 700,
  }: Given) => {
    server.elements = saved;
    return (
      <div style={{ display: "flex", width, height: 500 }}>
        <DesignEditor
          environmentId={environmentId}
          fileKey={`${environmentId}:shop`}
          design={{
            file: { format: 1, revision: 1, elements: saved, batches: [] },
            elements: shown,
            failure: null,
            error: null,
            refresh: () => {},
            change: () => {},
            turn: () => null,
            canUndo: false,
            canRedo: false,
          }}
          readOnly={false}
          maximized
          onToggleMaximized={undefined}
          history={{ button: null, isLooking, onLeave }}
          messages={{ design, threadId, draftTarget: draft ?? threadRef, canPointAt }}
        />
      </div>
    );
  };
  const screen = await render(view(first));
  const store = useComposerDraftStore.getState();
  return {
    ...screen,
    threadRef,
    onLeave,
    show: (next: Given) => screen.rerender(view(next)),
    write: (prompt: string) => store.setPrompt(threadRef, prompt),
    draft: () => useComposerDraftStore.getState().getComposerDraft(threadRef),
    pointedAt: () =>
      useComposerDraftStore
        .getState()
        .getComposerDraft(threadRef)
        ?.designElements.map(({ elementId }) => elementId as string) ?? [],
    record: (name: string) =>
      designElementRecord({
        environmentId,
        design,
        element: all().get(name)!,
      }),
  };
};
const press = async (name: string, modifiers: Array<"Shift"> = []) => {
  const place = () => document.querySelector(`[data-design-element="${name}"]`);
  await expect.poll(place).not.toBeNull();
  await page.elementLocator(place()!).click({ force: true, modifiers });
};
const background = () => page.getByRole("application").click({ position: { x: 6, y: 6 } });
const selected = () =>
  document
    .querySelector("[data-design-label][aria-pressed='true']")
    ?.getAttribute("data-design-label");

const selectedCount = () =>
  document.querySelectorAll("[data-design-label][aria-pressed='true']").length;
const chipOf = (record: Parameters<typeof designElementContextReference>[0]) =>
  formatInlineContextReference(designElementContextReference(record));

describe("selecting an element in Design", () => {
  it("puts it in the message with its version, and the next one takes its place", async () => {
    await using screen = await open();
    screen.write("is too dark");
    await press("home");
    await expect.poll(screen.pointedAt).toEqual(["home"]);
    expect(screen.draft()).toMatchObject({
      prompt: "[home](yunoo-context://v1/design-element/design-element_home) is too dark",
      designElements: [{ elementVersion: 3, name: "home", look: "phone", design }],
    });
    await press("cart");
    await expect.poll(screen.pointedAt).toEqual(["cart"]);
    expect(screen.draft()?.prompt).toBe(
      "[cart](yunoo-context://v1/design-element/design-element_cart) is too dark",
    );
  });

  it("does not bring back a label that was taken away, until something else is selected", async () => {
    await using screen = await open();
    await press("home");
    await expect.poll(screen.pointedAt).toEqual(["home"]);
    useComposerDraftStore.getState().setDesignElements(screen.threadRef, []);
    await press("home");
    await screen.show({
      saved: new Map([...all(), ["cart", element("cart", "frame", "first", { x: 300 })]]),
    });
    expect(screen.pointedAt()).toEqual([]);
    await press("cart");
    await expect.poll(screen.pointedAt).toEqual(["cart"]);
  });

  it("takes an unused label back with the selection, and leaves one the message speaks of", async () => {
    await using screen = await open();
    await press("home");
    await expect.poll(screen.pointedAt).toEqual(["home"]);
    await background();
    await expect.poll(screen.pointedAt).toEqual([]);
    await press("home");
    await expect.poll(screen.pointedAt).toEqual(["home"]);
    screen.write(`${screen.draft()!.prompt}is too dark`);
    await background();
    await expect.poll(selected).toBeUndefined();
    expect(screen.pointedAt()).toEqual(["home"]);
  });

  it("names none when several are selected, and one again when one is left", async () => {
    await using screen = await open();
    screen.write("is too dark");
    await press("home");
    await expect.poll(screen.pointedAt).toEqual(["home"]);
    await press("cart", ["Shift"]);
    await expect.poll(screen.pointedAt).toEqual([]);
    expect(screen.draft()?.prompt).toBe("is too dark");
    // News of the drawing do not touch what is written since.
    screen.write("are too dark");
    await screen.show({ saved: new Map(all()) });
    expect(screen.draft()?.prompt).toBe("are too dark");
    await press("home", ["Shift"]);
    await expect.poll(screen.pointedAt).toEqual(["cart"]);
  });

  it.each([
    ["one of several", ["home", "cart"], "align these two"],
    ["the only one", ["home"], ""],
  ])("does not change when %s is deleted and comes back", async (_, ids, words) => {
    await using screen = await open();
    for (const id of ids) await press(id, ["Shift"]);
    await expect.poll(screen.pointedAt).toEqual(ids.length > 1 ? [] : ["home"]);
    if (words !== "") screen.write(words);
    const written = screen.draft()?.prompt;
    await screen.show({ saved: all(ids.at(-1)!) });
    expect(screen.draft()?.prompt).toBe(written);
    await screen.show({ saved: new Map(all()) });
    await expect.poll(selectedCount).toBe(ids.length);
    expect(screen.draft()?.prompt).toBe(written);
  });

  it("leaves every other message alone", async () => {
    const store = useComposerDraftStore.getState();
    const edited = DraftId.make("edited");
    const readEdited = () => useComposerDraftStore.getState().getComposerDraft(edited)?.prompt;
    await using screen = await open();
    const far = `${chipOf(screen.record("far"))} is too dark`;
    store.setDesignElements(edited, [screen.record("far")], far);
    await press("home");
    await press("cart", ["Shift"]);
    await expect.poll(selectedCount).toBe(2);
    await screen.show({ draft: edited });
    await screen.show({ draft: edited, saved: all("cart") });
    expect(readEdited()).toBe(far);
    await screen.show({ draft: edited });
    expect(readEdited()).toBe(far);
    // It is for the message that was there, even when that one could not take it yet.
    await press("home");
    await expect.poll(readEdited).toContain("[home]");
    store.setDesignElements(edited, [screen.record("far")], far);
    await screen.show({ saved: all("cart"), shown: all() });
    await press("cart");
    await expect.poll(selected).toBe("cart");
    await screen.show({ draft: edited });
    await screen.show({ draft: edited, saved: new Map(all()) });
    expect(readEdited()).toBe(far);
    // And one selected while nobody could read it.
    await screen.show({ canPointAt: false });
    await press("home");
    await expect.poll(selected).toBe("home");
    await screen.show({ draft: edited });
    expect(readEdited()).toBe(far);
  });

  it("waits until the server has an element that was just drawn", async () => {
    await using screen = await open({ saved: all("cart"), shown: all() });
    await press("cart");
    await expect.poll(selected).toBe("cart");
    expect(screen.pointedAt()).toEqual([]);
    await screen.show({ saved: all() });
    await expect.poll(screen.pointedAt).toEqual(["cart"]);
  });

  it("keeps its label while an old version without it is shown", async () => {
    await using screen = await open();
    await press("home");
    await expect.poll(screen.pointedAt).toEqual(["home"]);
    await screen.show({ saved: all("home"), isLooking: true });
    await expect.poll(selected).toBeUndefined();
    expect(screen.pointedAt()).toEqual(["home"]);
    await screen.show({});
    await expect.poll(selected).toBe("home");
    expect(screen.pointedAt()).toEqual(["home"]);
  });

  it("does nothing to the message when nobody could read it", async () => {
    await using screen = await open({ canPointAt: false });
    await press("home");
    await expect.poll(selected).toBe("home");
    expect(screen.draft()).toBeNull();
  });

  it("goes into the message once that one has a bot to read it", async () => {
    await using screen = await open({ canPointAt: false });
    await press("home");
    await expect.poll(selected).toBe("home");
    screen.write("is too dark");
    expect(screen.pointedAt()).toEqual([]);
    await screen.show({});
    await expect.poll(screen.pointedAt).toEqual(["home"]);
  });

  it.each([
    ["a bot", "home", { canPointAt: false }],
    ["the server", "cart", { saved: all("cart"), shown: all() }],
  ])("stops waiting for %s when the message is sent", async (_, name, before) => {
    await using screen = await open(before);
    screen.write("the first one");
    await press(name);
    await expect.poll(selected).toBe(name);
    useComposerDraftStore.getState().clearComposerContent(screen.threadRef);
    screen.write("the next one");
    await screen.show({});
    await expect.poll(selected).toBe(name);
    expect(screen.draft()?.prompt).toBe("the next one");
    // Selected again, it is for this one.
    await background();
    await press(name);
    await expect.poll(screen.pointedAt).toEqual([name]);
  });

  it("is not told when it was made in an old version", async () => {
    await using screen = await open({ isLooking: true });
    await press("home");
    await expect.poll(selected).toBe("home");
    screen.write("is too dark");
    await screen.show({});
    await expect.poll(selected).toBe("home");
    expect(screen.draft()?.prompt).toBe("is too dark");
  });

  it("does not take one of several for the only one because the other went meanwhile", async () => {
    await using screen = await open({ canPointAt: false });
    await press("home");
    await press("cart", ["Shift"]);
    await expect.poll(selectedCount).toBe(2);
    screen.write("align these two");
    await screen.show({ canPointAt: false, saved: all("cart") });
    await screen.show({ saved: all("cart") });
    await expect.poll(selectedCount).toBe(1);
    expect(screen.draft()?.prompt).toBe("align these two");
  });

  it("is not a draft of its own", async () => {
    await using screen = await open();
    await press("home");
    await expect.poll(screen.pointedAt).toEqual(["home"]);
    const { composerDraftHasUserContent } = await import("~/composerDraftStore");
    expect(composerDraftHasUserContent(screen.draft())).toBe(false);
  });
});

describe("the label in the message being written", () => {
  const show = async (elements: Elements, name = "home") => {
    server.elements = elements;
    const record = designElementRecord({
      environmentId: EnvironmentId.make("here"),
      design,
      element: all().get(name)!,
    });
    const remove = vi.fn();
    const screen = await render(
      <RemoveContextChipContext value={remove}>
        <ComposerDesignElementChip record={record} />
      </RemoveContextChipContext>,
    );
    return Object.assign(screen, { remove });
  };

  it("follows the name of the element", async () => {
    await using _ = await show(new Map([["home", element("home", "frame", null, { name: "Hi" })]]));
    await expect.element(page.getByText("Hi", { exact: true })).toBeVisible();
  });

  it("says that the element was deleted", async () => {
    await using _ = await show(new Map());
    await expect.element(page.getByText("home, deleted")).toBeVisible();
  });

  it("is taken away with the keyboard", async () => {
    await using screen = await show(all());
    await userEvent.keyboard("{Tab}");
    await expect.element(page.getByRole("button", { name: "Remove home" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(screen.remove).toHaveBeenCalledOnce();
  });
});

describe("the label in the editor", () => {
  it("stays away when writing goes on, and undo brings it back", async () => {
    server.elements = all();
    const record = designElementRecord({
      environmentId: EnvironmentId.make("here"),
      design,
      element: all().get("home")!,
    });
    const reference = formatInlineContextReference(designElementContextReference(record));
    const written = { value: "" };
    const editorRef = createRef<ComposerPromptEditorHandle>();
    function Composer() {
      const [{ value, cursor }, set] = useState({
        value: `${reference} is too dark`,
        cursor: 0,
      });
      written.value = value;
      return (
        <ComposerPromptEditorTiptap
          editorRef={editorRef}
          value={value}
          cursor={cursor}
          contextRecords={new Map([[record.contextId, { kind: "design-element", record }]])}
          skills={[]}
          disabled={false}
          placeholder=""
          onChange={(next, at) => set({ value: next, cursor: at })}
          onPaste={() => {}}
        />
      );
    }
    await using _ = await render(<Composer />);
    await page.getByRole("button", { name: "Remove home" }).click();
    await expect.poll(() => written.value).toBe("is too dark");
    await userEvent.keyboard("It ");
    await expect.poll(() => written.value).toBe("It is too dark");
    await userEvent.keyboard("{Control>}zz{/Control}");
    await expect.poll(() => written.value).toBe(`${reference} is too dark`);
  });
});

describe("the label of a sent message", () => {
  const pressLabel = async (
    { threadRef, record }: Awaited<ReturnType<typeof open>>,
    name: string,
    more: Partial<ReturnType<typeof record>> = {},
  ) => {
    await using _ = await render(
      <SentDesignElementChip
        record={{ ...record(name), ...more }}
        threadRef={threadRef}
        copyMarkdown=""
      />,
    );
    await page.getByRole("button", { name: `Show ${name} in Design` }).click();
  };

  it("opens Design on its element, on the page that has it", async () => {
    await using screen = await open();
    await press("home");
    await pressLabel(screen, "far");
    await expect.poll(selected).toBe("far");
    const box = document.querySelector("[data-design-element='far']")!.getBoundingClientRect();
    const canvas = page.getByRole("application").element().getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(canvas.left);
    expect(box.right).toBeLessThanOrEqual(canvas.right);
    const { byThreadKey } = useRightPanelStore.getState();
    expect(JSON.stringify(Object.values(byThreadKey))).toContain('"design"');
  });

  it("comes closer when the view shows too much to see it", async () => {
    const wide = new Map(all());
    wide.set("poster", element("poster", "frame", "first", { x: 0, y: 9000, height: 9000 }));
    await using screen = await open({ saved: wide, width: 390 });
    const width = () =>
      document.querySelector("[data-design-element='cart']")!.getBoundingClientRect().width;
    await expect.poll(width).toBeLessThan(20);
    await pressLabel(screen, "cart");
    await expect.poll(width).toBeGreaterThan(100);
  });

  it.each([
    ["was deleted", "This element was deleted", {}],
    [
      "is in another design",
      "This element is in another design",
      { design: { type: "project", projectId: ProjectId.make("other") } as const },
    ],
  ])("says so when the element %s", async (_, title, more) => {
    const said = vi.spyOn(toastManager, "add").mockReturnValue("said");
    await using screen = await open({ saved: all("far") });
    await pressLabel(screen, "far", more);
    await expect.poll(() => said.mock.calls.map(([toast]) => toast.title)).toEqual([title]);
    said.mockRestore();
  });

  it("leaves an old version first", async () => {
    await using screen = await open({ isLooking: true });
    await pressLabel(screen, "cart");
    await expect.poll(() => screen.onLeave.mock.calls.length).toBeGreaterThan(0);
    expect(selected()).toBeUndefined();
    await screen.show({});
    await expect.poll(selected).toBe("cart");
  });
});

describe("opening Design from the work of a bot", () => {
  const id = (name: string) => DesignElementId.make(name);
  const shownPage = () => document.querySelector("[data-design-element='far']") !== null;

  it("goes to the page, or to where the bot was on it, without a word in the message", async () => {
    await using screen = await open();
    openDesignAt(screen.threadRef, { pageId: id("second") });
    await expect.poll(shownPage).toBe(true);
    openDesignAt(screen.threadRef, { pageId: id("first"), elementId: id("cart") });
    const offCenter = () => {
      const cart = document.querySelector("[data-design-element='cart']")?.getBoundingClientRect();
      const canvas = page.getByRole("application").element().getBoundingClientRect();
      return cart === undefined
        ? Infinity
        : Math.abs(cart.x + cart.width / 2 - canvas.x - canvas.width / 2);
    };
    await expect.poll(offCenter).toBeLessThan(2);
    expect(selected()).toBeUndefined();
    expect(screen.pointedAt()).toEqual([]);
  });

  it("goes to the page when the element is gone since", async () => {
    await using screen = await open();
    openDesignAt(screen.threadRef, { pageId: id("second"), elementId: id("gone") });
    await expect.poll(shownPage).toBe(true);
  });

  it("says when the page is not there, and stays where it was", async () => {
    await using screen = await open();
    const add = vi.spyOn(toastManager, "add");
    openDesignAt(screen.threadRef, { pageId: id("gone") });
    await expect
      .poll(() => add.mock.lastCall?.[0])
      .toMatchObject({ title: "This page is not in this design" });
    expect(shownPage()).toBe(false);
  });
});
