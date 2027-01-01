import { type DesignElement, DesignElementId } from "@yunoo/contracts";
import { DESIGN_LOOK_SIDE, DesignLookAnswer, designLookPage } from "@yunoo/shared/designLook";
import tideFile from "@fontsource/bagel-fat-one/files/bagel-fat-one-latin-400-normal.woff2?url";
import * as Base64 from "effect/encoding/Base64";
import * as Schema from "effect/Schema";
import { createRef } from "react";
import { expect, it } from "vite-plus/test";
import { commands, page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";
import { DesignCanvas } from "../DesignCanvas";
import { designCamera } from "../designCameras";
import { designTree } from "../designTree";
import "../fonts/designFontFiles";
import { importedFont } from "../fonts/designFonts";
import { keepImportedFont } from "../fonts/importedFonts";
import { keepImage } from "../images/imageStore";

type Props = DesignElement["props"];
const element = (id: string, type: string, parentId: string | null, props: Props = {}) => ({
  id: DesignElementId.make(id),
  parentId: parentId === null ? null : DesignElementId.make(parentId),
  order: "a0",
  type,
  version: 1,
  props,
});
const at = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const fill = (color: string) => ({ base: { order: "a0", kind: "solid", color } });
const words = (text: string, more: Props = {}) => ({
  runs: { base: { order: "a0", text } },
  fills: fill("#1c2b4a"),
  fontSize: 20,
  ...more,
});
const PHOTO = "b".repeat(64);
const TIDE = "c".repeat(64);
const COLUMN = {
  mode: "column",
  gap: 10,
  padding: { top: 20, right: 20, bottom: 20, left: 20 },
};
const TRAP = '</script><img src="https://example.invalid/a.png" onerror="alert(1)">';

/** In the order it is written. */
const DRAWING = [
  element("page", "page", null),
  element("login", "frame", "page", {
    ...at(40, 40, 300, 260),
    fills: fill("#ffffff"),
    layout: COLUMN,
  }),
  element("long", "text", "login", {
    ...at(0, 0, 240, 30),
    ...words("A sentence that is too long for its box, by far"),
  }),
  element("tide", "text", "login", {
    ...words("Tide", {
      grow: "width",
      fontFamily: "Tide",
      fontFile: { asset: TIDE, lightest: 400, heaviest: 400 },
    }),
  }),
  element("turned", "rectangle", "login", {
    ...at(0, 0, 80, 40),
    rotation: 15,
    fills: fill("#ff5a46"),
  }),
  element("tall", "rectangle", "login", { ...at(0, 0, 200, 300), fills: fill("#3366ff") }),
  element("night", "frame", "page", { ...at(380, 40, 240, 260), fills: fill("#101114") }),
  element("caveat", "text", "night", {
    ...at(20, 20, 200, 60),
    ...words(TRAP, { fontFamily: "Caveat", fills: fill("#ffffff") }),
  }),
  element("cut", "mask", "night"),
  element("aphoto", "image", "cut", { ...at(20, 120, 180, 120), asset: PHOTO, fit: "cover" }),
  element("bbround", "ellipse", "cut", at(40, 130, 100, 100)),
  element("hidden", "rectangle", "page", { ...at(900, 900, 10, 10), hidden: true }),
  element("other", "page", null),
  element("huge", "frame", "other", { ...at(0, 0, 6272, 784), fills: fill("#ffffff") }),
  // Strokes thinner than a pixel once it is smaller, each at another height between two pixels.
  ...[0, 101, 202, 303].map((y, index) =>
    element(`thin${index}`, "text", "huge", { ...at(40, y, 400, 40), ...words("————") }),
  ),
].map((each, index): DesignElement => ({ ...each, order: `a${index.toString(36)}` }));

const photo = async () => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 48, height: 32 });
  const context = canvas.getContext("2d")!;
  for (const [index, color] of ["#d04030", "#30a060", "#3050c0", "#e0c040"].entries()) {
    context.fillStyle = color;
    context.fillRect((index % 2) * 24, index < 2 ? 0 : 16, 24, 16);
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
  return new Uint8Array(await blob!.arrayBuffer());
};

const decodeAnswer = Schema.decodeSync(Schema.fromJsonString(DesignLookAnswer));
/** Opens the page as the server's browser does, with a drawing in it. */
async function look(file: string, elementId: string) {
  const tide = new Uint8Array(await (await fetch(tideFile)).arrayBuffer());
  const frame = document.createElement("iframe");
  frame.style.cssText = `position:fixed;top:0;left:0;border:0;width:${DESIGN_LOOK_SIDE}px;height:800px;background:#fff;z-index:9`;
  frame.srcdoc = designLookPage(file, {
    elementId,
    elements: DRAWING,
    files: [
      { asset: PHOTO, data: Base64.encode(await photo()) },
      { asset: TIDE, data: Base64.encode(tide) },
    ],
    background: "#ffffff",
  });
  const loaded = new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
  document.body.append(frame);
  await loaded;
  const inside = frame.contentWindow as Window & {
    readonly YunooDesignLook?: { readonly answer: Promise<string> };
  };
  const answer = decodeAnswer(await inside.YunooDesignLook!.answer);
  return { answer, frame, [Symbol.dispose]: () => frame.remove() };
}

async function pixels(shot: string, { width, height }: { width: number; height: number }) {
  const image = new Image();
  image.src = `data:image/png;base64,${shot}`;
  await image.decode();
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, width, height).data;
}

it("draws a page as the canvas does, from what is in it alone", async () => {
  await page.viewport(DESIGN_LOOK_SIDE, 800);
  const file = await commands.designLook();
  const policy = /Content-Security-Policy" content="([^"]+)"/.exec(file)![1]!;
  expect(policy).toContain("default-src 'none'");
  expect(policy).not.toMatch(/https?:|connect-src|\*/);
  // One import too many brings the whole web app along.
  expect(/<script>([\s\S]*)<\/script>/.exec(file)![1]!.length).toBeLessThan(500_000);

  let size: { width: number; height: number };
  let drawn: Uint8ClampedArray;
  {
    using shown = await look(file, "page");
    const { answer, frame } = shown;
    expect(answer.scale).toBe(1);
    size = answer.size!;
    const boxes = new Map(answer.boxes.map((box) => [box.id, box]));
    expect(boxes.get("tall")!.height).toBe(300);
    expect(boxes.get("tall")!.y + 300).toBeGreaterThan(260);
    // Above it, so they show.
    expect(boxes.get("tide")!.y).toBeLessThan(boxes.get("turned")!.y);
    expect(boxes.get("turned")!.y).toBeLessThan(boxes.get("tall")!.y);
    expect(boxes.get("long")).toMatchObject({ width: 240, height: 30, lines: 48 });
    expect(frame.contentDocument!.querySelector("img")).toBeNull();
    drawn = await pixels(await page.screenshot({ element: frame, save: false }), size);
  }

  keepImage(PHOTO, await photo());
  const tideBytes = await (await fetch(tideFile)).arrayBuffer();
  const tide = importedFont("Tide", { asset: TIDE, lightest: 400, heaviest: 400 });
  await keepImportedFont(tide, { bytes: tideBytes, mimeType: "font/woff2" });
  await Promise.all(
    ["Inter", "Caveat"].map((name) => document.fonts.load(`20px "${name} Variable"`, "abc")),
  );
  const elements = new Map(DRAWING.map((each) => [each.id as string, each]));
  const tree = designTree(elements, "page", 1, () => false);
  // The corner of the picture: 24 units around the two screens, with their shadows.
  const left = Math.min(...tree.top.slice(0, 2).map(({ ink }) => ink.x)) - 24;
  const top = Math.min(...tree.top.slice(0, 2).map(({ ink }) => ink.y)) - 24;
  const camera = designCamera("look");
  camera.set({ x: left + size.width / 2, y: top + size.height / 2, zoom: 1 }, { saved: false });
  await using screen = await render(
    <div data-testid="paper" style={{ position: "relative", background: "#ffffff", ...size }}>
      <style>{`[data-design-label]{visibility:hidden}[data-testid=paper]>*{will-change:transform}`}</style>
      <DesignCanvas
        ref={createRef()}
        camera={camera}
        elements={elements}
        tree={tree}
        revision={1}
        selectedIds={[]}
        isAdding={false}
        tool="hand"
        canEdit={false}
        size={size}
        onResize={() => {}}
        onSelect={() => {}}
        onChange={() => {}}
        onMenu={() => {}}
        onDrawn={() => {}}
        onWrite={() => {}}
        frameName="Frame"
        renderSize={() => null}
      />
    </div>,
  );
  await expect.poll(() => document.querySelector('[data-design-element="night"]')).not.toBeNull();
  const paper = screen.getByTestId("paper");
  const canvas = await pixels(await page.screenshot({ element: paper, save: false }), size);
  // A light shadow counts too.
  let off = 0;
  for (let index = 0; index < canvas.length; index += 4) {
    if ([0, 1, 2].some((part) => Math.abs(canvas[index + part]! - drawn[index + part]!) > 16))
      off++;
  }
  expect((4 * off) / canvas.length).toBeLessThan(0.001);
  // Something was compared.
  expect(new Set(canvas).size).toBeGreaterThan(50);
});

it("makes a large element smaller, and gives no picture of a hidden one", async () => {
  await page.viewport(DESIGN_LOOK_SIDE, 800);
  const file = await commands.designLook();
  {
    using huge = await look(file, "huge");
    expect(huge.answer).toMatchObject({
      size: { width: DESIGN_LOOK_SIDE, height: 196 },
      scale: 0.25,
    });
    const seen = { width: 120, height: 100 };
    const shot = await pixels(await page.screenshot({ element: huge.frame, save: false }), seen);
    const darkest = [0, 1, 2, 3].map((row) => {
      const from = row * 25 * seen.width * 4;
      return Math.min(...shot.subarray(from, from + 15 * seen.width * 4));
    });
    expect(Math.max(...darkest)).toBeLessThan(200);
  }
  // With the letters that go past its box.
  using long = await look(file, "long");
  expect(long.answer.size!.height).toBe(48);
  using hidden = await look(file, "hidden");
  expect(hidden.answer.size).toBeNull();
});
