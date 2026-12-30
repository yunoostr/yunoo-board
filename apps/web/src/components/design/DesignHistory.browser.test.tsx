import {
  AuthOrchestrationOperateScope,
  type Bot,
  type DesignElement,
  DesignElementId,
  DesignError,
  type DesignVersion,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { DraftId } from "~/composerDraftStore";
import { designCamera } from "./designCameras";
import { DesignPanel } from "./DesignPanel";

interface File {
  readonly format: number;
  readonly revision: number;
  readonly elements: ReadonlyMap<string, DesignElement>;
  readonly batches: ReadonlyArray<string>;
}
const server = vi.hoisted(() => ({
  file: null as unknown,
  versions: [] as ReadonlyArray<unknown>,
  past: new Map<string, unknown>(),
  /** Why a version cannot be read, and how many times it was asked again. */
  failure: null as unknown,
  asked: 0,
  readOnly: false,
  hasVersions: true,
  sent: [] as Array<{ readonly name: string; readonly input: unknown }>,
  answer: (_name: string, _input: unknown): unknown => null,
  told: new Set<() => void>(),
}));

vi.mock("~/state/design", () => ({
  designEnvironment: {
    file: () => "file",
    versions: () => "versions",
    version: ({ input }: { input: { versionId: string } }) => `version:${input.versionId}`,
    apply: "apply",
    restoreVersion: "restore",
    copyVersion: "copy",
  },
}));
vi.mock("~/state/query", async (original) => ({
  ...(await original<object>()),
  useEnvironmentQuery: (asked: string | null) => {
    const data = useSyncExternalStore(
      (told) => {
        server.told.add(told);
        return () => server.told.delete(told);
      },
      () =>
        asked === "file"
          ? server.file
          : asked === "versions"
            ? server.versions
            : (server.past.get(asked?.slice("version:".length) ?? "") ?? null),
    );
    const failure = asked?.startsWith("version:") && data === null ? server.failure : null;
    return {
      data: asked === "versions" ? { format: 1, revision: 1, versions: data } : data,
      error: failure === null ? null : "It failed.",
      failure,
      refresh: () => void (server.asked += 1),
    };
  },
}));
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand:
    (name: string) =>
    async ({ input }: { input: unknown }) => {
      server.sent.push({ name, input });
      return server.answer(name, input);
    },
}));
vi.mock("~/state/session", async (original) => ({
  ...(await original<object>()),
  useEnvironmentScopeDenied: (_: EnvironmentId, scope: string) =>
    scope === AuthOrchestrationOperateScope && server.readOnly,
}));
vi.mock("~/state/entities", async (original) => ({
  ...(await original<object>()),
  useServerConfigs: () => ({
    get: () => ({ environment: { capabilities: { designVersions: server.hasVersions } } }),
  }),
}));
vi.mock("~/state/bots", async (original) => ({
  ...(await original<object>()),
  useBotsOf: () => ({ bots: [{ id: "sora", name: "Sora" } as Bot], loaded: true }),
}));
vi.mock("~/components/bots/BotFace", () => ({ BotFace: () => <span data-bot-face /> }));

const element = (name: string, type: string, parent: string | null): DesignElement => ({
  id: DesignElementId.make(name),
  parentId: parent === null ? null : DesignElementId.make(parent),
  order: "a0",
  type,
  version: 1,
  props: { name, x: 0, y: 0, width: 200, height: 200 },
});
const fileOf = (revision: number, ...frames: ReadonlyArray<string>): File => ({
  format: 1,
  revision,
  batches: [],
  elements: new Map(
    [element("home", "page", null), ...frames.map((name) => element(name, "frame", "home"))].map(
      (each) => [each.id as string, each],
    ),
  ),
});
/** The same file with a text and a rectangle on its page, clear of the frames. */
const withShapes = (file: File, characters: string): File => ({
  ...file,
  elements: new Map(file.elements)
    .set("words", {
      ...element("words", "text", "home"),
      order: "a1",
      props: {
        name: "words",
        x: 0,
        y: 220,
        width: 200,
        height: 40,
        runs: { base: { order: "a0", text: characters } },
      },
    })
    .set("box", {
      ...element("box", "rectangle", "home"),
      order: "a2",
      props: { name: "box", x: 0, y: 280, width: 200, height: 80 },
    }),
});
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 29, 10, minutes)).toISOString();
const version = (id: string, revision: number, more: Partial<DesignVersion>): DesignVersion => ({
  id,
  revision,
  kind: "drawn",
  by: { type: "owner" },
  title: null,
  sourceAt: null,
  changes: 3,
  startedAt: at(revision),
  endedAt: at(revision),
  ...more,
});
const REQUEST = version("request", 5, {
  by: { type: "bot", botId: "sora" as Bot["id"] },
  title: "Draw the home screen",
});

const tell = (change: () => void) =>
  act(() => {
    change();
    for (const told of server.told) told();
  });

/** A server that has drawn the present file, and an older version that a bot made. */
const reset = () => {
  server.file = fileOf(9, "new");
  server.versions = [version("hand", 9, {}), REQUEST];
  server.past = new Map([["request", fileOf(5, "old")]]);
  server.failure = null;
  server.asked = 0;
  server.readOnly = false;
  server.hasVersions = true;
  server.sent = [];
  server.answer = () => AsyncResult.success({ revision: 10, versions: {} });
};

let files = 0;
const open = async (width = 1150, given: () => void = () => {}) => {
  reset();
  given();
  await page.viewport(1280, 720);
  files += 1;
  return render(
    <div style={{ display: "flex", width, height: 600 }}>
      <DesignPanel
        environmentId={EnvironmentId.make(`history-${files}`)}
        state="on"
        threadId={ThreadId.make("thread")}
        projectId={ProjectId.make("project")}
        threadStarted
        draftTarget={DraftId.make("draft")}
        conversation={null}
        maximized
        onToggleMaximized={() => {}}
      />
    </div>,
  );
};
const button = (name: string | RegExp) => page.getByRole("button", { name });
const banner = () => page.getByRole("status").filter({ hasText: "Version from" });
const textOf = (role: string, name?: string) =>
  page.getByRole(role, name === undefined ? {} : { name }).element().textContent;
const frames = () =>
  [...document.querySelectorAll<HTMLElement>("[data-design-element]")].map(
    ({ dataset }) => dataset.designElement,
  );
const lookAtRequest = async () => {
  await button("History").click();
  await button(/Draw the home screen/).click();
  await expect.poll(frames).toEqual(["old"]);
};

describe("the history of a design", () => {
  it("shows a version without sending anything, and comes back", async () => {
    await using screen = await open();
    await lookAtRequest();
    await expect.poll(() => banner().element().textContent).toMatch(/^Version from .+ Nothing is/);
    await expect.element(page.getByRole("toolbar")).not.toBeInTheDocument();
    // Someone draws meanwhile: the version stays.
    await tell(() => {
      server.file = fileOf(10, "new", "newer");
    });
    expect(frames()).toEqual(["old"]);
    await button(/^You Now/).click();
    await expect.poll(frames).toEqual(["new", "newer"]);
    await expect.element(banner()).not.toBeInTheDocument();
    await button(/Draw the home screen/).click();
    await button("Close the history").click();
    await expect.poll(frames).toEqual(["new", "newer"]);
    expect(server.sent).toEqual([]);
    await screen.unmount();
  });

  it("restores what was seen, and stays on it until the drawing is back", async () => {
    await using _ = await open();
    await lookAtRequest();
    // Drawn after the person left the present drawing: the server must hear of what they saw.
    await tell(() => {
      server.file = fileOf(12, "new", "newer");
    });
    server.answer = () => AsyncResult.success({ revision: 13, versions: {} });
    await button("Restore this version").click();
    await expect.poll(() => server.sent.length).toBe(1);
    expect(server.sent[0]).toEqual({
      name: "restore",
      input: {
        target: { type: "project", projectId: "project" },
        versionId: "request",
        revision: 5,
        seenRevision: 9,
        batchId: expect.any(String),
      },
    });
    expect(frames()).toEqual(["old"]);
    await tell(() => {
      server.file = fileOf(13, "old");
    });
    await expect.element(banner()).not.toBeInTheDocument();
    expect(frames()).toEqual(["old"]);
  });

  it("says that the design changed, and restores nothing", async () => {
    await using _ = await open();
    server.answer = () =>
      AsyncResult.failure(
        Cause.fail(new DesignError({ reason: "conflict", message: "It changed." })),
      );
    await lookAtRequest();
    await button("Restore this version").click();
    await expect.poll(() => textOf("alert")).toMatch(/Nothing was restored/);
    expect(server.sent).toHaveLength(1);
    await button("See the design as it is now").click();
    await expect.poll(frames).toEqual(["new"]);
  });

  it("copies the page it shows, and opens the copy", async () => {
    await using _ = await open();
    server.answer = () => AsyncResult.success({ revision: 10, versions: { copy: 1 } });
    await lookAtRequest();
    await button("Make a copy of it").click();
    await expect.poll(() => server.sent.length).toBe(1);
    expect(server.sent[0]).toEqual({
      name: "copy",
      input: {
        target: { type: "project", projectId: "project" },
        versionId: "request",
        revision: 5,
        pageId: "home",
        name: expect.stringMatching(/^home, copy from /),
        batchId: expect.any(String),
      },
    });
    const copied = fileOf(10, "new");
    await tell(() => {
      server.file = {
        ...copied,
        elements: new Map(copied.elements)
          .set("copy", { ...element("copy", "page", null), order: "a1" })
          .set("copied", element("copied", "frame", "copy")),
      };
    });
    await expect.poll(frames).toEqual(["copied"]);
  });

  it.each([
    ["this device only looks", () => void (server.readOnly = true), /can look at designs/],
    [
      "a newer Yunoo made the file",
      () => void (server.file = { ...fileOf(9, "new"), format: 99 }),
      /newer version of Yunoo/,
    ],
  ] satisfies ReadonlyArray<readonly [string, () => void, RegExp]>)(
    "offers only to look when %s",
    async (_why, given, said) => {
      await using _ = await open(1150, given);
      await lookAtRequest();
      await expect.poll(() => textOf("complementary", "History")).toMatch(said);
      await expect.element(button("Restore this version")).not.toBeInTheDocument();
      await expect.element(button("Make a copy of it")).not.toBeInTheDocument();
    },
  );

  it("keeps its presses from the canvas and leaves it room in a narrow panel", async () => {
    await using _ = await open(380);
    const camera = (): DOMRect =>
      document.querySelector("[data-design-element]")!.getBoundingClientRect();
    await lookAtRequest();
    const before = camera().toJSON();
    await banner().click();
    await page.getByRole("heading", { name: "History" }).click();
    expect(camera().toJSON()).toEqual(before);
    const canvas = page.getByRole("application").element().getBoundingClientRect();
    const panel = page
      .getByRole("complementary", { name: "History" })
      .element()
      .getBoundingClientRect();
    expect(canvas.height).toBeGreaterThan(200);
    expect(panel.top).toBeGreaterThanOrEqual(canvas.bottom);
    expect(panel.width).toBe(380);
    expect(server.sent).toEqual([]);
  });

  const drawn = (id: string) =>
    page.elementLocator(document.querySelector(`[data-design-element="${id}"]`)!);
  const typing = () => page.getByRole("textbox", { name: "Text" });

  it.each([304, 320, 352])("shows every button of its header whole at %i px", async (width) => {
    await using _ = await open(width, () => {
      const file = fileOf(9, "new");
      const home = element("home", "page", null);
      const name = "Screens of the evening bakery, second try, with the notes of everyone";
      const named = { ...home, props: { ...home.props, name } };
      server.file = { ...file, elements: new Map(file.elements).set("home", named) };
    });
    const camera = designCamera(`history-${files}:home`);
    await expect.poll(() => camera.get()).not.toBeNull();
    const header = document.querySelector("[data-design-panel] > header")!;
    const spilled = () => {
      let end = header.getBoundingClientRect().left;
      return [...header.querySelectorAll("button")].flatMap((each, index) => {
        const { left, right } = each.getBoundingClientRect();
        // The name of the page, which comes first, is cut short on purpose.
        const isWhole = index === 0 || each.scrollWidth <= each.clientWidth;
        const isClear = left >= end - 0.5 && right <= header.getBoundingClientRect().right;
        end = right;
        return isWhole && isClear ? [] : [each.getAttribute("aria-label") ?? each.textContent];
      });
    };
    for (const zoom of [0.57, 1, 32]) {
      await act(() => camera.set({ x: 0, y: 0, zoom }));
      await expect.poll(spilled, { message: `zoom ${zoom}` }).toEqual([]);
    }
    expect(header.querySelectorAll("button")).toHaveLength(9);
    await expect.element(button("Conversation")).toBeVisible();
  });

  it("takes no gesture, key or text on a text and a shape of a version", async () => {
    await using _ = await open(1150, () => {
      server.file = withShapes(fileOf(9, "new"), "now");
      server.past.set("request", withShapes(fileOf(5, "old"), "before"));
    });
    await button("History").click();
    await button(/Draw the home screen/).click();
    await expect.poll(frames).toEqual(["old", "words", "box"]);
    const canvas = page.getByRole("application");
    const place = () => drawn("box").element().getBoundingClientRect();
    for (const id of ["words", "box"]) {
      await drawn(id).click({ force: true });
      await userEvent.keyboard("{Enter}");
      await drawn(id).dblClick({ force: true });
      await expect.element(typing()).not.toBeInTheDocument();
    }
    for (const key of ["t", "r", "o", "f", "v"]) {
      (canvas.element() as HTMLElement).focus();
      await userEvent.keyboard(key);
      const { x, y } = place();
      await userEvent.dragAndDrop(canvas, canvas, {
        sourcePosition: { x: 300, y: 200 },
        targetPosition: { x: 320, y: 210 },
      });
      // Whatever the key asked for, a drag moves the view.
      await expect.poll(() => [place().x - x, place().y - y]).toEqual([20, 10]);
      await expect.element(typing()).not.toBeInTheDocument();
    }
    await userEvent.keyboard("{Delete}{ArrowLeft}");
    expect(frames()).toEqual(["old", "words", "box"]);
    expect(server.sent).toEqual([]);
  });

  it("selects in a version, and exports it as it was", async () => {
    await using _ = await open(1150, () => {
      server.file = withShapes(fileOf(9, "new"), "now");
      server.past.set("request", withShapes(fileOf(5, "old"), "before"));
    });
    await button("History").click();
    await button(/Draw the home screen/).click();
    await expect.poll(frames).toContain("old");
    await drawn("words").click({ force: true });
    await button("Export").click();
    await button("SVG").click();
    const preview = page.getByRole("img", { name: "Preview of the export" });
    const shown = () => preview.element().querySelector("image")!.getAttribute("href");
    await expect.poll(shown).toContain("before");
    expect(shown()).not.toContain("foreignObject");
    expect(server.sent).toEqual([]);
  });

  it("sends the text being typed before a version takes its place", async () => {
    await using _ = await open(1150, () => {
      server.file = withShapes(fileOf(9, "new"), "now");
    });
    await button("History").click();
    await drawn("words").dblClick({ force: true });
    await typing().fill("typed");
    // A press that leaves the focus in the field, as a finger does.
    (button(/Draw the home screen/).element() as HTMLElement).click();
    await expect.poll(() => server.sent.length).toBe(1);
    expect(server.sent[0]).toMatchObject({
      name: "apply",
      input: {
        operations: [{ type: "update", id: "words", props: { runs: { base: { text: "typed" } } } }],
      },
    });
    // It waits for the file that has the text, so that restoring does not take it for a stranger's.
    expect(frames()).toEqual(["new", "words", "box"]);
    await tell(() => {
      server.file = withShapes(fileOf(10, "new"), "typed");
    });
    await expect.poll(frames).toEqual(["old"]);
    await button("Restore this version").click();
    await expect.poll(() => server.sent.length).toBe(2);
    expect(server.sent[1]).toMatchObject({ name: "restore", input: { seenRevision: 10 } });
  });

  it("begins no text while a version is on its way", async () => {
    await using _ = await open(1150, () => {
      server.file = withShapes(fileOf(9, "new"), "now");
      server.past.clear();
    });
    await button("History").click();
    await button(/Draw the home screen/).click();
    await drawn("words").dblClick({ force: true });
    await expect.element(typing()).not.toBeInTheDocument();
    await tell(() => {
      server.past = new Map([["request", fileOf(5, "old")]]);
    });
    await expect.poll(frames).toEqual(["old"]);
    expect(server.sent).toEqual([]);
  });

  it("says a version is no longer kept only when the server says so", async () => {
    await using _ = await open(1150, () => {
      server.past.clear();
      server.failure = new Error("offline");
    });
    await button("History").click();
    await button(/Draw the home screen/).click();
    await expect.poll(() => textOf("alert")).toMatch(/could not be opened. Check the connection/);
    await button("Try again").click();
    expect(server.asked).toBe(1);
    await tell(() => {
      server.failure = new DesignError({ reason: "not-found", message: "It is gone." });
      server.versions = [...server.versions];
    });
    await expect.poll(() => textOf("alert")).toMatch(/no longer kept/);
    await expect.element(button("Try again")).not.toBeInTheDocument();
    await button("See the design as it is now").click();
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    expect(frames()).toEqual(["new"]);
  });

  it("is not offered by a server that keeps no versions", async () => {
    await using _ = await open(1150, () => (server.hasVersions = false));
    await expect.poll(frames).toEqual(["new"]);
    await expect.element(button("History")).not.toBeInTheDocument();
  });
});
