import { fileOf } from "../../../../test/designFile";
import { render } from "../../../../test/render";
import type { DesignElements } from "@yunoo/client-runtime/state/design";
import {
  type DesignAddAssetInput,
  DesignElementId,
  type DesignOperation,
  EnvironmentId,
  ThreadId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { copyDesign, DESIGN_CLIPBOARD, writeCopied } from "../designClipboard";
import { showDesignPage } from "../designCameras";
import { DesignEditor, type DesignEditorProps } from "../DesignEditor";
import { designTree } from "../designTree";
import { keepImage } from "./imageFiles";

const server = vi.hoisted(() => ({
  hasImages: true,
  added: [] as Array<DesignAddAssetInput>,
  uploads: 0,
  /** What the server waits for before it answers. */
  gate: Promise.resolve(),
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock("~/state/environments", async (original) => ({
  ...(await original<typeof import("~/state/environments")>()),
  useEnvironment: () => ({
    connection: { phase: "connected" },
    serverConfig: { environment: { capabilities: { designImages: server.hasImages } } },
  }),
}));
vi.mock("~/state/design", async (original) => ({
  designEnvironment: {
    ...(await original<typeof import("~/state/design")>()).designEnvironment,
    addAsset: {
      label: "add",
      run: (_: object, { input }: { readonly input: DesignAddAssetInput }) =>
        Effect.promise(async () => {
          server.added.push(input);
          await server.gate;
          return { asset: "new", mimeType: "image/png" };
        }),
    },
  },
}));
vi.mock("@yunoo/client-runtime/state/attachments", async (original) => ({
  ...(await original<typeof import("@yunoo/client-runtime/state/attachments")>()),
  runAttachmentUploadCycle: () =>
    Effect.sync(() => {
      server.uploads += 1;
      return { status: "uploaded", attachmentId: "sent" };
    }),
}));
vi.mock("~/components/ui/toast", async (original) => ({
  ...(await original<typeof import("~/components/ui/toast")>()),
  toastManager: { add: toast },
}));

let photo: Uint8Array<ArrayBuffer>;
const makePhoto = async () => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 80, height: 40 });
  canvas.getContext("2d")!.fillRect(0, 0, 40, 40);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
  photo = new Uint8Array(await blob!.arrayBuffer());
  keepImage("old", photo);
};

const sent = vi.fn<(operations: ReadonlyArray<DesignOperation>) => void>();
const DRAWN = fileOf(
  ["board", "page", "frame", { x: 0, y: 0, width: 400, height: 300 }],
  [
    "picture",
    "board",
    "image",
    { x: 20, y: 20, width: 100, height: 100, asset: "old", adjust: { contrast: 0.5 } },
  ],
  [
    "box",
    "board",
    "rectangle",
    {
      x: 200,
      y: 20,
      width: 100,
      height: 100,
      fills: { base: { order: "a0", kind: "solid", color: "#ff0000" } },
    },
  ],
);
let files = 0;
const open = async (hasImages = true, drawing = DRAWN) => {
  await makePhoto();
  Object.assign(server, { hasImages, added: [], uploads: 0, gate: Promise.resolve() });
  toast.mockClear();
  sent.mockClear();
  await page.viewport(1280, 720);
  const fileKey = `images-${++files}`;
  const screen = await render(editorOf(fileKey, drawing));
  await expect.poll(() => document.querySelector('[data-design-element="box"]')).not.toBeNull();
  return Object.assign(screen, {
    /** What the editor shows from now on: the drawing, or an older version of it. */
    show: (elements: DesignElements, isLooking = false) =>
      screen.rerender(editorOf(fileKey, elements, isLooking)),
    openPage: (id: string) => showDesignPage(fileKey, id),
  });
};
const threadId = ThreadId.make("here");
const designWith = (elements: DesignElements): DesignEditorProps["design"] => ({
  file: { format: 1, revision: 1, elements, batches: [] },
  elements,
  failure: null,
  error: null,
  refresh: () => {},
  change: sent,
  canUndo: false,
  canRedo: false,
  turn: () => null,
});
const editorOf = (fileKey: string, elements: DesignElements, isLooking = false) => (
  <div style={{ display: "flex", width: "min(1200px, 100vw)", height: 700 }}>
    <DesignEditor
      environmentId={EnvironmentId.make("server")}
      fileKey={fileKey}
      design={designWith(elements)}
      history={{ button: null, isLooking }}
      readOnly={false}
      maximized
      onToggleMaximized={() => {}}
      messages={{
        design: { type: "thread", threadId },
        threadId,
        draftTarget: { environmentId: EnvironmentId.make("server"), threadId },
        canPointAt: false,
      }}
    />
  </div>
);
const drawn = (id: string) =>
  page.elementLocator(document.querySelector(`[data-design-element="${id}"]`)!);
const select = (id: string) => drawn(id).click({ force: true });
const transferOf = (...content: ReadonlyArray<File>) => {
  const transfer = new DataTransfer();
  for (const file of content) transfer.items.add(file);
  return transfer;
};
const drop = (file: File, on: string) => {
  const { x, y, width, height } = drawn(on).element().getBoundingClientRect();
  page
    .getByRole("application")
    .element()
    .dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        clientX: x + width / 2,
        clientY: y + height / 2,
        dataTransfer: transferOf(file),
      }),
    );
};
const chooser = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;

it("puts a dropped image in the frame under it, at its own size and under its name", async () => {
  await using _ = await open();
  drop(new File([photo], "Low tide.png"), "board");
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  expect(server.added).toMatchObject([{ use: "image", from: { attachmentId: "sent" } }]);
  expect(sent.mock.calls[0]![0]).toMatchObject([
    {
      type: "create",
      parentId: "board",
      elementType: "image",
      props: { name: "Low tide", x: 160, y: 130, width: 80, height: 40, asset: "new" },
    },
  ]);
});

it.each([
  ["no image, whatever its name", () => new File(["words"], "photo.png"), "PNG, JPEG, WebP or GIF"],
  ["too large", () => new File([new Uint8Array(21 * 1024 * 1024)], "photo.png"), "up to 20 MB"],
  ["cut short", () => new File([photo.slice(0, -30)], "photo.png"), "damaged"],
] as const)("says so when a file is %s, and sends nothing", async (_, file, message) => {
  await using _screen = await open();
  drop(file(), "board");
  await expect.poll(() => toast.mock.calls.length).toBe(1);
  expect(JSON.stringify(toast.mock.calls[0])).toContain(message);
  expect(server.uploads).toBe(0);
  expect(sent).not.toHaveBeenCalled();
});

it("replaces an image without touching its frame or its settings", async () => {
  await using screen = await open();
  await select("picture");
  await screen.getByRole("button", { name: "Replace" }).click();
  await userEvent.upload(chooser(), new File([photo], "other.png"));
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  expect(sent.mock.calls[0]![0]).toEqual([
    { type: "update", id: "picture", expectedVersion: 1, props: { asset: "new" } },
  ]);
});

it("makes an image of a plain fill", async () => {
  await using screen = await open();
  await select("box");
  await screen.getByRole("button", { name: /^Fill, / }).click();
  await screen.getByRole("button", { name: "Image", exact: true }).click();
  await userEvent.upload(chooser(), new File([photo], "sea.png"));
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  expect(sent.mock.calls[0]![0]).toMatchObject([
    { id: "box", props: { fills: { base: { kind: "image", asset: "new", color: null } } } },
  ]);
});

it("crops to a shape with the box following, and gives up with Escape", async () => {
  await using screen = await open();
  await select("picture");
  await screen.getByRole("button", { name: "Crop" }).click();
  await expect.poll(() => document.querySelector("[data-design-crop]")).not.toBeNull();
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.querySelector("[data-design-crop]")).toBeNull();
  expect(sent).not.toHaveBeenCalled();

  await screen.getByRole("button", { name: "Crop" }).click();
  await screen.getByRole("button", { name: "4:3" }).click();
  await screen
    .getByRole("toolbar", { name: "Crop the image" })
    .getByRole("button", { name: "Crop" })
    .click();
  // The image is 200 by 100 behind its square frame, so 4:3 is 115.47 wide until its height stops it.
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  const [change] = sent.mock.calls[0]![0];
  expect(change).toMatchObject({
    id: "picture",
    props: { width: 115.47, height: 86.603, crop: { width: 0.57735, height: 0.866025 } },
  });
  expect(change).not.toHaveProperty("props.asset");
});

it("gives an image that filled its frame the size of its crop", async () => {
  const layout = { mode: "column", align: "start" };
  await using screen = await open(
    true,
    fileOf(
      ["board", "page", "frame", { x: 0, y: 0, width: 400, height: 300, layout }],
      ["picture", "board", "image", { height: 100, asset: "old", sizing: { horizontal: "fill" } }],
      ["box", "board", "rectangle", { width: 100, height: 100 }],
    ),
  );
  await select("picture");
  await screen.getByRole("button", { name: "Crop" }).click();
  await screen.getByRole("button", { name: "1:1" }).click();
  await screen
    .getByRole("toolbar", { name: "Crop the image" })
    .getByRole("button", { name: "Crop" })
    .click();
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  const [change] = sent.mock.calls[0]![0];
  expect(change).toMatchObject({
    id: "picture",
    props: { width: 200, height: 200, sizing: { horizontal: null } },
  });
  expect(change).not.toHaveProperty("props.x");
});

it("brings the images of a copy from another design before it is put down", async () => {
  await using _ = await open();
  pasteFromElsewhere();
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  expect(server.added).toMatchObject([
    { from: { type: "design", target: { threadId: "other" }, asset: "old" } },
  ]);
  expect(sent.mock.calls[0]![0]).toMatchObject([{ type: "create", props: { asset: "old" } }]);
});

const TWO_PAGES: DesignElements = new Map([
  ...DRAWN,
  ["second", { ...DRAWN.get("page")!, id: DesignElementId.make("second"), order: "b0" }],
]);
const without = (elements: DesignElements, ...ids: ReadonlyArray<string>): DesignElements =>
  new Map([...elements].filter(([id]) => !ids.includes(id)));
/** Holds the answer of the server until `answer` is called. */
const holdServer = () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  server.gate = promise;
  return resolve;
};
const isAsked = () => expect.poll(() => server.added.length).toBe(1);
const pasteFromElsewhere = () => {
  const target = { type: "thread", threadId: ThreadId.make("other") } as const;
  const from = { environmentId: EnvironmentId.make("server"), target };
  const copied = copyDesign(designTree(DRAWN, "page", 0), DRAWN, ["picture"], false, from)!;
  const clipboardData = new DataTransfer();
  clipboardData.setData(DESIGN_CLIPBOARD, writeCopied(copied));
  page
    .getByRole("application")
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData }));
};

it("puts an image on the page it was dropped on, when another one is open by then", async () => {
  await using screen = await open(true, TWO_PAGES);
  const answer = holdServer();
  drop(new File([photo], "sea.png"), "board");
  await isAsked();
  screen.openPage("second");
  await expect.poll(() => document.querySelector('[data-design-element="box"]')).toBeNull();
  answer();
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  expect(sent.mock.calls[0]![0]).toMatchObject([
    { type: "create", parentId: "board", props: { x: 160, y: 130 } },
  ]);
  expect(toast).not.toHaveBeenCalled();
});

it("puts a copy on the page it was pasted on, when another one is open by then", async () => {
  await using screen = await open(true, without(TWO_PAGES, "picture"));
  const answer = holdServer();
  pasteFromElsewhere();
  await isAsked();
  screen.openPage("second");
  await expect.poll(() => document.querySelector('[data-design-element="box"]')).toBeNull();
  answer();
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  expect(sent.mock.calls[0]![0]).toMatchObject([{ type: "create", parentId: "board" }]);
});

it.each([
  ["a dropped image", () => drop(new File([photo], "sea.png"), "board")],
  ["a copy", () => pasteFromElsewhere()],
] as const)("leaves the keys to a message being written when %s is there", async (_, bring) => {
  await using screen = await open();
  const answer = holdServer();
  bring();
  await isAsked();
  const message = document.createElement("textarea");
  screen.container.append(message);
  message.focus();
  await userEvent.keyboard("vr");
  answer();
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  await screen.show(new Map(DRAWN));
  await userEvent.keyboard("{Backspace}s");
  expect(message.value).toBe("vs");
  expect(sent).toHaveBeenCalledTimes(1);
});

it("does not end a text being written on the drawing when an image is there", async () => {
  const words = [
    "words",
    "board",
    "text",
    { x: 20, y: 130, width: 160, height: 30, fontSize: 16, text: "Low" },
  ] as const;
  const drawing = new Map([...DRAWN, ...without(fileOf(words), "page")]);
  await using screen = await open(true, drawing);
  const answer = holdServer();
  drop(new File([photo], "sea.png"), "board");
  await isAsked();
  await drawn("words").dblClick({ force: true });
  await userEvent.keyboard("{End} tide");
  const writing = document.activeElement;
  expect(writing?.textContent).toContain("tide");
  answer();
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  await screen.show(new Map(drawing));
  expect(document.activeElement).toBe(writing);
  expect(sent.mock.calls[0]![0]).toMatchObject([{ type: "create", elementType: "image" }]);
});

const replace = async (screen: Awaited<ReturnType<typeof open>>) => {
  await select("picture");
  await screen.getByRole("button", { name: "Replace" }).click();
  await userEvent.upload(chooser(), new File([photo], "sea.png"));
};
const fill = async (screen: Awaited<ReturnType<typeof open>>) => {
  await select("box");
  await screen.getByRole("button", { name: /^Fill, / }).click();
  await screen.getByRole("button", { name: "Image", exact: true }).click();
  await userEvent.upload(chooser(), new File([photo], "sea.png"));
};
const dropIt = () => drop(new File([photo], "sea.png"), "board");
const NOT_ADDED = "“sea.png” was not added";
it.each([
  ["a dropped image", "an older version is open", dropIt, DRAWN, true, NOT_ADDED],
  ["a dropped image", "its page is gone", dropIt, null, false, NOT_ADDED],
  ["another image", "an older version is open", replace, DRAWN, true, NOT_ADDED],
  ["another image", "its element is gone", replace, without(DRAWN, "picture"), false, NOT_ADDED],
  ["an image as a fill", "an older version is open", fill, DRAWN, true, NOT_ADDED],
  ["a copy", "an older version is open", pasteFromElsewhere, DRAWN, true, "could not be pasted"],
  ["a copy", "its page is gone", pasteFromElsewhere, null, false, "could not be pasted"],
] as const)(
  "says that %s was not added when %s by then",
  async (_, _when, bring, then, isLooking, said) => {
    await using screen = await open(true, TWO_PAGES);
    const answer = holdServer();
    await bring(screen);
    await isAsked();
    await screen.show(
      then ?? without(TWO_PAGES, "page", ...without(DRAWN, "page").keys()),
      isLooking,
    );
    answer();
    await expect.poll(() => toast.mock.calls.length).toBe(1);
    expect(JSON.stringify(toast.mock.calls[0])).toContain(said);
    expect(JSON.stringify(toast.mock.calls[0])).toContain("can no longer be changed");
    expect(sent).not.toHaveBeenCalled();
  },
);

it("has room for every tool on one line of a small phone", async () => {
  await using screen = await open();
  await page.viewport(360, 740);
  const bar = screen.getByRole("toolbar", { name: "Tools" }).element();
  for (const name of [/^Select/, /^Pen/, /^Image/, /^Comment/]) {
    await expect.element(screen.getByRole("button", { name }).first()).toBeVisible();
  }
  const { left, right } = bar.getBoundingClientRect();
  expect(left).toBeGreaterThanOrEqual(8);
  expect(right).toBeLessThanOrEqual(352);
  const lines = new Set(
    [...bar.children].map((tool) => {
      const { top, height } = tool.getBoundingClientRect();
      return Math.round(top + height / 2);
    }),
  );
  expect(lines.size).toBe(1);
});

it("makes layers of the code of an SVG, and says what it left out", async () => {
  await using _ = await open(false);
  const paste = (text: string) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    page
      .getByRole("application")
      .element()
      .dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData }));
  };
  paste('<svg viewBox="0 0 24 24"><path d="M2 2h9v9z"/><circle r="4"/><text>a</text><use/></svg>');
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  expect(sent.mock.calls[0]![0]).toMatchObject([
    { type: "create", elementType: "group", props: { name: "Pasted icons" } },
    { type: "create", elementType: "path" },
    { type: "create", elementType: "path" },
  ]);
  expect(JSON.stringify(toast.mock.calls)).toContain("2 elements of the SVG were left out");
  toast.mockClear();
  paste(
    '<svg><linearGradient id="a"><stop/></linearGradient><path d="M2 2h9v9" fill="url(#a)"/></svg>',
  );
  expect(JSON.stringify(toast.mock.calls)).toContain(
    "The gradients of the SVG became plain colors",
  );
  toast.mockClear();
  paste('<svg stroke="red" stroke-linecap="round"><path d="M2 2h9"/></svg>');
  expect(JSON.stringify(toast.mock.calls)).toContain(
    "The strokes of the SVG are no longer rounded",
  );
  paste("<svg><path></svg>");
  expect(toast).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(toast.mock.calls[1])).toContain("This SVG was not added");
  expect(sent).toHaveBeenCalledTimes(3);
});

it("takes the shapes of an SVG file, never its picture", async () => {
  await using _ = await open();
  drop(new File(['<svg><path d="M0 0h9v9z"/></svg>'], "icon.png"), "board");
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  expect(sent.mock.calls[0]![0]).toMatchObject([
    { type: "create", parentId: "board", elementType: "path" },
  ]);
  expect(server.uploads).toBe(0);
});

it("offers no image on a server that cannot keep one", async () => {
  await using screen = await open(false);
  await expect.element(screen.getByRole("button", { name: /^Text/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /^Image/ }).query()).toBeNull();
});
