/**
 * The picture of an element that a bot gets: built on its own (`apps/web/vite/designLook.ts`) and
 * opened by the server's browser, with the whole file in the page and no network. `DesignShape` draws
 * it, as it does on the canvas.
 */
import type { DesignElement } from "@yunoo/contracts";
import {
  DESIGN_LOOK_SIDE,
  type DesignLookAnswer,
  type DesignLookBox,
  DesignLookInput,
} from "@yunoo/shared/designLook";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import "../fonts/designFontFiles";
import { asDrawn } from "../combine/combinedNode";
import { DesignShape } from "../DesignShape";
import { textRoom } from "../designText";
import { type DesignNode, type DesignTree, designTree } from "../designTree";
import { boundsOf, type DesignRect, grown } from "../designView";
import { DRAWING_RULES } from "../export/drawingRules";
import { exportFonts } from "../export/exportFonts";
import { aloneBox, isHidden, measuredDrawing } from "../export/measureDrawing";
import { importedFontsOf } from "../fonts/fontsOfText";
import { keepImportedFont } from "../fonts/importedFonts";
import { keepImage } from "../images/imageStore";

/** With the classes that only a page has, and an image that is not there. */
const styles = `${DRAWING_RULES}
.bg-muted-foreground\\/15{background:rgb(128 128 128/.15)}`;

const decodeInput = Schema.decodeSync(Schema.fromJsonString(DesignLookInput));

/** Around the screens of a page, in units of the drawing. */
const AROUND = 24;

/** Each image that could be read, ready to be painted. */
async function keepFiles({ elements, files }: DesignLookInput) {
  const fonts = new Map(importedFontsOf(elements).map((font) => [font.asset, font]));
  const images: Array<HTMLImageElement> = [];
  await Promise.all(
    files.map(async ({ asset, data }) => {
      const bytes = new Uint8Array(Result.getOrThrow(Base64.decode(data)));
      const font = fonts.get(asset);
      if (font !== undefined) {
        // One that cannot be drawn with leaves its text in the default font, as on the canvas.
        await keepImportedFont(font, { bytes: bytes.buffer, mimeType: "font/woff2" }).catch(
          () => {},
        );
        return;
      }
      const kept = keepImage(asset, bytes);
      if (kept === null) return;
      const image = new Image();
      image.src = kept.url;
      images.push(image);
      await image.decode().catch(() => {});
    }),
  );
  return images;
}

interface Shown {
  readonly nodes: ReadonlyArray<DesignNode>;
  readonly area: DesignRect;
}
/** What the picture is of. Null when nothing of it shows. */
function shownOf(tree: DesignTree, elementId: string): Shown | null {
  if (elementId === tree.page) {
    const nodes = tree.top.filter((node) => !isHidden(tree, node));
    const around = boundsOf(nodes.map(({ ink }) => ink));
    return around === null ? null : { nodes, area: grown(around, AROUND, AROUND) };
  }
  const chosen = tree.nodes.get(elementId);
  if (chosen === undefined || isHidden(tree, chosen)) return null;
  const node = { ...asDrawn(chosen), box: aloneBox(tree, chosen) };
  return { nodes: [node], area: measuredDrawing(node).area };
}

function boxesOf(tree: DesignTree, elementId: string, fonts: number): Array<DesignLookBox> {
  const boxes: Array<DesignLookBox> = [];
  const visit = (node: DesignNode, isInside: boolean) => {
    const { element, outline, children } = node;
    const isLooked = isInside || element.id === elementId;
    const { x, y, width, height } = outline;
    boxes.push({
      id: element.id,
      x,
      y,
      width,
      height,
      ...(isLooked && element.type === "text" && { lines: textRoom(element, width, fonts).height }),
    });
    for (const child of children) visit(child, isLooked);
  };
  for (const node of tree.top) visit(node, elementId === tree.page);
  return boxes;
}

const painted = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });

async function look(): Promise<DesignLookAnswer> {
  const sheet = document.createElement("style");
  sheet.textContent = styles;
  document.head.append(sheet);

  const input = decodeInput(document.getElementById("drawing")?.textContent ?? "");
  const { elementId, background } = input;
  const elements = new Map<string, DesignElement>(
    input.elements.map((element) => [element.id, element]),
  );
  let page = elements.get(elementId);
  while (page !== undefined && page.parentId !== null) page = elements.get(page.parentId);
  const nothing: DesignLookAnswer = { size: null, scale: 1, boxes: [] };
  if (page?.type !== "page") return nothing;
  const pageId = page.id;

  const images = await keepFiles(input);
  /** With every combination worked out: nobody waits for the page to answer in between. */
  const treeWith = (fonts: number) => designTree(elements, pageId, fonts, () => false);
  // A frame is as large as its texts, so each of them needs its font before anything is placed.
  const used = treeWith(1).top.flatMap((node) => exportFonts(node).used);
  await Promise.all(
    used.map(({ family, letters }) =>
      document.fonts.load(`16px ${JSON.stringify(family)}`, letters),
    ),
  );
  const tree = treeWith(2);
  const shown = shownOf(tree, elementId);
  if (shown === null) return nothing;

  const { nodes, area } = shown;
  const scale = Math.min(1, DESIGN_LOOK_SIDE / area.width, DESIGN_LOOK_SIDE / area.height);
  const size = { width: Math.ceil(area.width * scale), height: Math.ceil(area.height * scale) };
  const frame = document.createElement("div");
  Object.assign(frame.style, {
    position: "absolute",
    left: "0",
    top: "0",
    width: `${size.width}px`,
    height: `${size.height}px`,
    overflow: "hidden",
    background,
    // A layer of its own has letters smoothed in gray. Else a machine set for it gives them colored edges.
    // Not on what is scaled: that layer would be painted in full, then shrunk, and lose thin strokes.
    willChange: "transform",
  });
  const world = document.createElement("div");
  Object.assign(world.style, {
    position: "absolute",
    left: "0",
    top: "0",
    transformOrigin: "0 0",
    transform: `scale(${scale}) translate(${-area.x}px, ${-area.y}px)`,
  });
  frame.append(world);
  document.body.append(frame);
  flushSync(() =>
    createRoot(world).render(
      nodes.map((node) => <DesignShape key={node.element.id} node={node} writingId={null} />),
    ),
  );
  await document.fonts.ready;
  await painted();
  // Held until now, so the browser does not have to read them again.
  images.length = 0;
  return { size, scale, boxes: boxesOf(tree, elementId, 2) };
}

/** What the server waits for, as JSON. */
export const answer = look().then((said) => JSON.stringify(said));
