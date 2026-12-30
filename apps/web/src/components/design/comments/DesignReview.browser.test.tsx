import {
  AuthOrchestrationOperateScope,
  type Bot,
  type DesignCommentRow,
  type DesignElement,
  DesignElementId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@yunoo/contracts";
import tideFile from "@fontsource/bagel-fat-one/files/bagel-fat-one-latin-400-normal.woff2?url";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { DraftId } from "~/composerDraftStore";
import { act, render } from "../../../../test/render";
import { DesignPanel } from "../DesignPanel";
import { importedFont } from "../fonts/designFonts";
import { keepImportedFont } from "../fonts/importedFonts";
import { keepImage } from "../images/imageFiles";
import { addComment } from "./commentStore";

const server = vi.hoisted(() => ({
  file: null as unknown,
  past: null as unknown,
  rows: [] as ReadonlyArray<unknown>,
  /** The bot still works on the comments. */
  isAtWork: false,
  readOnly: false,
  isKnown: true,
  asked: new Set<string>(),
  sent: [] as Array<{ readonly name: string; readonly input: unknown }>,
  answer: (_name: string, _input: unknown): unknown => null,
  told: new Set<() => void>(),
}));

vi.mock("~/state/design", () => ({
  designEnvironment: {
    file: () => "file",
    commentWork: () => "work",
    versions: () => "versions",
    version: ({ input }: { input: { versionId: string; revision: number } }) =>
      `version:${input.versionId}:${input.revision}`,
    apply: "apply",
    undoComments: "undo",
    keepComments: "keep",
  },
}));
vi.mock("~/state/assets", async (original) => ({
  ...(await original<object>()),
  assetEnvironment: {
    createUrl: ({ input }: { input: { resource: { asset: string } } }) => {
      server.asked.add(`image:${input.resource.asset}`);
      throw new Error("Not there yet.");
    },
  },
}));
vi.mock("~/state/query", async (original) => ({
  ...(await original<object>()),
  useEnvironmentQuery: (asked: string | null) => {
    if (asked !== null) server.asked.add(asked);
    const known = useSyncExternalStore(
      (told) => {
        server.told.add(told);
        return () => server.told.delete(told);
      },
      () =>
        asked === "file"
          ? server.file
          : asked === "work"
            ? server.rows
            : asked?.startsWith("version:")
              ? server.past
              : null,
    );
    const data =
      asked === "work"
        ? { rows: known }
        : asked === "versions"
          ? { format: 1, revision: 1, versions: [] }
          : known;
    return { data, error: null, failure: null, refresh: () => {} };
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
    get: () => ({
      environment: {
        capabilities: {
          design: true,
          designVersions: true,
          designInMessages: true,
          designComments: true,
          designCommentWork: server.isKnown,
        },
      },
      settings: { designEnabled: true },
    }),
  }),
  useThreadShell: () => ({
    source: { botId: "sora" },
    runtimeMode: "full-access",
    interactionMode: "default",
    runtime: { activeRunId: server.isAtWork ? "run" : null },
  }),
}));
vi.mock("~/state/bots", async (original) => ({
  ...(await original<object>()),
  useBotsOf: () => ({ bots: [{ id: "sora", name: "Sora" } as Bot], loaded: true }),
}));
vi.mock("~/components/bots/BotFace", () => ({ BotFace: () => <span data-bot-face /> }));

const element = (
  name: string,
  type: string,
  parent: string | null,
  props: DesignElement["props"] = {},
): DesignElement => ({
  id: DesignElementId.make(name),
  parentId: parent === null ? null : DesignElementId.make(parent),
  order: "a0",
  type,
  version: 1,
  props: { name, x: 0, y: 0, width: 200, height: 200, ...props },
});
const fileOf = (revision: number, ...drawn: ReadonlyArray<DesignElement>) => ({
  format: 1,
  revision,
  batches: [],
  elements: new Map(
    [
      element("first", "page", null),
      element("home", "frame", "first"),
      element("cart", "frame", "first", { x: 260 }),
      ...drawn,
    ].map((each) => [each.id as string, each]),
  ),
});
const price = (width: number) =>
  element("price", "rectangle", "home", { x: 40, y: 60, width, height: 40 });
const row = (elementId: string, more: Partial<DesignCommentRow> = {}): DesignCommentRow => ({
  messageId: MessageId.make("message"),
  elementId: DesignElementId.make(elementId),
  threadId: ThreadId.make("thread"),
  botId: "sora" as Bot["id"],
  comments: [`About ${elementId}`],
  answer: `Done with ${elementId}`,
  state: "made",
  before: { versionId: "work", revision: 4 },
  ...more,
});
const tell = (change: () => void) =>
  act(() => {
    change();
    for (const told of server.told) told();
  });

let files = 0;
const open = async (
  rows: ReadonlyArray<DesignCommentRow>,
  { width = 1150, given = () => {} }: { width?: number; given?: () => void } = {},
) => {
  server.file = fileOf(9, price(120));
  server.past = fileOf(4, price(60));
  server.rows = rows;
  server.isAtWork = false;
  server.readOnly = false;
  server.isKnown = true;
  server.asked.clear();
  server.sent = [];
  server.answer = () => AsyncResult.success({ left: [] });
  files += 1;
  given();
  await page.viewport(1280, 720);
  return render(
    <div style={{ display: "flex", width, height: 600 }}>
      <DesignPanel
        environmentId={EnvironmentId.make(`review-${files}`)}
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
const panel = () => page.getByRole("complementary", { name: "Answers to your comments" });
const rowOf = (text: string) => panel().getByRole("button", { name: new RegExp(text) });
/** On the canvas, not in the small pictures. */
const widthOfPrice = () =>
  [...document.querySelectorAll<HTMLElement>('[data-design-element="price"]')].find(
    (drawn) => drawn.closest("aside") === null,
  )?.style.width;
const sentTo = (name: string) =>
  server.sent.filter((each) => each.name === name).map(({ input }) => input);
const names = (...ids: ReadonlyArray<string>) =>
  ids.map((elementId) => ({ messageId: "message", elementId }));

describe("the answers to comments on a design", () => {
  it("wait behind a reminder, then show under each comment with what it changed", async () => {
    await using _ = await open([
      row("price"),
      row("cart", { state: "none", before: null, answer: "It is fine as it is." }),
      row("home", { state: "none", before: null, answer: null }),
    ]);
    await button("2 answers to your comments").click();
    await expect.element(panel().getByRole("heading", { name: "1 change" })).toBeVisible();
    await expect.element(panel().getByText("home, price")).toBeVisible();
    await expect.element(panel().getByText("It is fine as it is.")).toBeVisible();
    await expect.element(panel().getByText(/^No answer to this comment/)).toBeVisible();
    await expect.element(button(/answers to your comments/)).not.toBeInTheDocument();
    // Only what changed has a mark on the canvas, which opens its row.
    expect(document.querySelectorAll('[aria-label^="Change of"]')).toHaveLength(1);
    await button("Change of home, price").click();
    await expect.element(rowOf("About price")).toHaveAttribute("aria-expanded", "true");
    const pictures = () =>
      [...panel().element().querySelectorAll<HTMLElement>('[data-design-element="price"]')].map(
        ({ style }) => style.width,
      );
    await expect.poll(pictures).toEqual(["60px", "120px"]);
    await tell(() => (server.isAtWork = true));
    await panel().getByRole("button", { name: "Close the answers" }).click();
    await button("2 answers to your comments").click();
    await expect.element(panel().getByText("Sora has not answered yet.")).toBeVisible();
  });

  it("show the image that was there before, which the present drawing no longer has", async () => {
    const picture = (asset: string) =>
      element("photo", "image", "home", { x: 20, y: 20, width: 80, height: 40, asset });
    await using _ = await open([row("photo")], {
      given: () => {
        server.file = fileOf(9, picture("now"));
        server.past = fileOf(4, picture("then"));
      },
    });
    await button("1 answer to your comments").click();
    await rowOf("About photo").click();
    await expect.poll(() => [...server.asked]).toContain("image:then");
    const urls: Array<string> = [];
    for (const asset of ["then", "now"]) {
      const canvas = Object.assign(document.createElement("canvas"), { width: 80, height: 40 });
      canvas.getContext("2d")!.fillRect(0, 0, asset === "then" ? 40 : 80, 40);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
      const bytes = new Uint8Array(await blob!.arrayBuffer());
      await act(() => void urls.push(keepImage(asset, bytes)!.url));
    }
    const pictures = () =>
      [
        ...panel()
          .element()
          .querySelectorAll<HTMLElement>('[data-design-element="photo"] > [style*="url"]'),
      ].map(({ style }) => style.backgroundImage);
    await expect.poll(pictures).toEqual(urls.map((url) => `url("${url}")`));
  });

  it("show a text in the font it had before, and in the one a bot gave it", async () => {
    const fileFor = (letter: string) => ({
      asset: letter.repeat(64),
      lightest: 400,
      heaviest: 400,
    });
    const text = (fontFamily: string, letter: string) =>
      element("title", "text", "home", {
        grow: "width",
        runs: { one: { order: "a0", text: "Low tide" } },
        fontSize: 32,
        fontFamily,
        fontFile: fileFor(letter),
      });
    await using _ = await open([row("title")], {
      given: () => {
        server.file = fileOf(9, text("Foam", "e"));
        server.past = fileOf(4, text("Tide", "f"));
      },
    });
    await expect.poll(() => [...server.asked]).toContain(`image:${"e".repeat(64)}`);
    // Nothing on the canvas is written with it yet.
    expect([...server.asked]).not.toContain(`image:${"f".repeat(64)}`);
    await button("1 answer to your comments").click();
    await rowOf("About title").click();
    await expect.poll(() => [...server.asked]).toContain(`image:${"f".repeat(64)}`);

    const titles = () => [
      ...panel().element().querySelectorAll<HTMLElement>('[data-design-element="title"]'),
    ];
    const familyOf = (drawn: HTMLElement | undefined) =>
      drawn === undefined
        ? ""
        : [drawn, ...drawn.querySelectorAll("*")]
            .map((part) => getComputedStyle(part).fontFamily)
            .join();
    const widths = () => titles().map(({ offsetWidth }) => offsetWidth);
    await expect.poll(() => widths().length).toBe(2);
    const [inInter] = widths();
    const bytes = await (await fetch(tideFile)).arrayBuffer();
    const come = (name: string, letter: string) =>
      act(() =>
        keepImportedFont(importedFont(name, fileFor(letter)), { bytes, mimeType: "font/woff2" }),
      );
    // Each picture takes its own font, and the room that font needs.
    await come("Tide", "f");
    await expect.poll(() => widths()[0]).not.toBe(inInter);
    expect(widths()[1]).toBe(inInter);
    expect(familyOf(titles()[0])).toContain(`design-font-${"f".repeat(64)}`);
    expect(familyOf(titles()[0])).not.toContain("e".repeat(64));
    await come("Foam", "e");
    await expect.poll(() => widths()[1]).toBe(widths()[0]);
    expect(familyOf(titles()[1])).toContain(`design-font-${"e".repeat(64)}`);

    // On the canvas too, where the present one is then only in its picture.
    await button("Before").click();
    const onCanvas = () =>
      [...document.querySelectorAll<HTMLElement>('[data-design-element="title"]')].find(
        (drawn) => drawn.closest("aside") === null,
      );
    await expect.poll(() => familyOf(onCanvas())).toContain(`design-font-${"f".repeat(64)}`);
  });

  it("compare the whole drawing with the one before, which takes no change", async () => {
    await using _ = await open([row("price")]);
    await expect.poll(widthOfPrice).toBe("120px");
    await button("1 answer to your comments").click();
    await tell(() => (server.past = null));
    await button("Before").click();
    // Until it is there, the present one stays.
    expect(widthOfPrice()).toBe("120px");
    await tell(() => (server.past = fileOf(4, price(60))));
    await expect.poll(widthOfPrice).toBe("60px");
    expect(server.asked).toContain("version:work:4");
    const drawn = document.querySelector('[data-design-element="home"]')!;
    await page.elementLocator(drawn).click({ force: true, position: { x: 10, y: 12 } });
    await userEvent.keyboard("{Delete}");
    expect(sentTo("apply")).toEqual([]);
    await button("After").click();
    await expect.poll(widthOfPrice).toBe("120px");
    await button("Before").click();
    await expect.poll(widthOfPrice).toBe("60px");
    await panel().getByRole("button", { name: "Close the answers" }).click();
    await expect.poll(widthOfPrice).toBe("120px");
  });

  it("are undone one by one or together, and say what stays", async () => {
    await using _ = await open([row("price"), row("cart"), row("home", { state: "lost" })]);
    await button("3 answers to your comments").click();
    await rowOf("About price").click();
    await panel().getByRole("button", { name: "Undo this change" }).click();
    await expect.poll(() => sentTo("undo")).toMatchObject([{ elements: names("price") }]);
    await tell(() => {
      server.rows = [
        row("price", { state: "undone", before: null }),
        row("cart"),
        row("home", { state: "lost", before: null }),
      ];
    });
    await expect
      .element(panel().getByText("Undone. The element is as it was before."))
      .toBeVisible();
    await expect.element(panel().getByText("This change is too old to be undone.")).toBeVisible();
    await expect
      .element(panel().getByRole("button", { name: "Undo this change" }))
      .not.toBeInTheDocument();

    server.answer = () => AsyncResult.success({ left: names("cart") });
    await panel().getByRole("button", { name: "Undo all" }).click();
    await expect.poll(() => sentTo("undo")).toMatchObject([{}, { elements: names("cart") }]);
    await expect
      .element(panel().getByText(/^This element, or something around it, was changed since\./))
      .toBeVisible();
  });

  it("go away once they are kept, and ask once however often the answer is lost", async () => {
    await using _ = await open([row("price"), row("cart")]);
    await button("2 answers to your comments").click();
    let lost = 1;
    server.answer = () => {
      if (lost-- > 0) return AsyncResult.failure(Cause.die("The connection was lost."));
      void tell(() => (server.rows = []));
      return AsyncResult.success({});
    };
    await panel().getByRole("button", { name: "Keep all" }).dblClick();
    await expect.element(panel()).not.toBeInTheDocument();
    expect(sentTo("keep")).toHaveLength(2);
    expect(sentTo("keep")[1]).toMatchObject({ elements: names("price", "cart") });
    await expect.element(button(/answers? to your comments/)).not.toBeInTheDocument();
  });

  it("only show on a device that looks, and on a server that knows them", async () => {
    {
      await using _ = await open([row("price")], { given: () => (server.readOnly = true) });
      await button("1 answer to your comments").click();
      await rowOf("About price").click();
      await expect
        .element(panel().getByText("This device can look at designs, not change them."))
        .toBeVisible();
      await expect.element(button("Before")).toBeVisible();
      await expect.element(button(/Undo|Keep/)).not.toBeInTheDocument();
    }
    await using _ = await open([row("price")], { given: () => (server.isKnown = false) });
    await expect.poll(widthOfPrice).toBe("120px");
    expect(server.asked).not.toContain("work");
    await expect.element(button(/answers? to your comments/)).not.toBeInTheDocument();
  });

  it("give their place to the history and to the comments, one list at a time", async () => {
    await using _ = await open([row("price")], {
      given: () =>
        void addComment(`review-${files}:project:project`, {
          id: "note",
          elementId: "cart",
          at: { x: 0.5, y: 0.5 },
          text: "Darker",
        }),
    });
    await button("1 comment not sent yet").click();
    await expect.element(page.getByRole("complementary", { name: "Comments" })).toBeVisible();
    // Back to the select tool, what is not sent is still said.
    await userEvent.keyboard("v");
    await button("1 comment not sent yet").click();
    await button("1 answer to your comments").click();
    await expect.element(panel()).toBeVisible();
    await expect
      .element(page.getByRole("complementary", { name: "Comments" }))
      .not.toBeInTheDocument();
    await button("History").click();
    await expect.element(panel()).not.toBeInTheDocument();
    await button("1 answer to your comments").click();
    await expect.element(panel()).toBeVisible();
  });
});
