/** One element as a drawing of its own, for a file. */
import { asDrawn } from "../combine/combinedNode";
import type { DesignBox } from "../designGeometry";
import type { DesignNode } from "../designTree";
import type { DesignSize } from "../designView";
import { whenLoaded } from "../images/imageFiles";
import { imagesOf } from "../images/imageStore";
import { type ExportedImage, imageData, uprightData } from "../images/imageSvg";
import { importedFontsSettled } from "../fonts/importedFonts";
import { DRAWING_RULES } from "./drawingRules";
import { exportFonts, fontSheet } from "./exportFonts";
import { type MeasuredDrawing, measuredDrawing } from "./measureDrawing";

const imagesIn = ({ element, children }: DesignNode): ReadonlyArray<string> =>
  element.props.hidden === true ? [] : [...imagesOf(element), ...children.flatMap(imagesIn)];

export interface PreparedDrawing extends MeasuredDrawing {
  readonly size: DesignSize;
  readonly fonts: ReturnType<typeof exportFonts>;
  /** The images it shows, by name. */
  readonly images: ReadonlyMap<string, ExportedImage>;
  /** The style sheet with the fonts in it. */
  readonly fontRules: string;
}

/** `box` is from `aloneBox`. Fails when a font or an image cannot be read: the file would show
 * something else. */
export async function exportDrawing(
  selected: DesignNode,
  box: DesignBox,
): Promise<PreparedDrawing> {
  const node = { ...asDrawn(selected), box };
  await importedFontsSettled();
  const fonts = exportFonts(node);
  const files = await whenLoaded([...new Set(imagesIn(node))]);
  const images = new Map(
    await Promise.all(
      [...files].map(
        async ([asset, file]) =>
          [asset, { data: await uprightData(file), size: file.size }] as const,
      ),
    ),
  );
  // The lines break with the fonts that are there: those of a text never shown yet come in first.
  const [fontRules] = await Promise.all([
    fontSheet(fonts.files),
    ...fonts.used.map(({ family, letters }) =>
      document.fonts.load(`16px ${JSON.stringify(family)}`, letters),
    ),
  ]);
  const drawing = measuredDrawing(node);
  let { html } = drawing;
  // An address of this page is worth nothing in a file, nor in a picture that loads nothing.
  for (const file of files.values()) html = html.replaceAll(file.url, await imageData(file));
  return {
    ...drawing,
    html,
    images,
    // A text that does not show needs no word about its font.
    fonts: exportFonts(node, drawing.shown.ids),
    fontRules,
    size: drawing.area,
  };
}

/** The drawing as a picture of a web page, drawn by the browser that draws the canvas. */
export function drawingPage({ area, html, fontRules }: PreparedDrawing): string {
  const { width, height } = area;
  const style = `<style>${xmlEscaped(DRAWING_RULES + fontRules)}</style>`;
  // A browser puts outlines on whole pixels of the screen, which are finer than units on a sharp one.
  const fine = window.devicePixelRatio;
  const page = `<div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:${width}px;height:${height}px;overflow:hidden;zoom:${fine};transform:scale(${1 / fine});transform-origin:0 0">${style}${html}</div>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="${width}" height="${height}">${page}</foreignObject></svg>`;
}
const xmlEscaped = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/**
 * What is worked out from a drawing, once. With photos in it that takes long, and the panel shows many
 * drawings again each time one more is ready. It goes with the drawing, when the panel closes.
 */
export function oncePerDrawing<Made>(
  make: (drawing: PreparedDrawing) => Made,
): (drawing: PreparedDrawing) => Made {
  const known = new WeakMap<PreparedDrawing, { readonly made: Made }>();
  return (drawing) => {
    const kept = known.get(drawing) ?? { made: make(drawing) };
    known.set(drawing, kept);
    return kept.made;
  };
}
