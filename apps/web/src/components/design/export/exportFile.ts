/** The files an export makes: how large, under which name, and the picture itself. */
import type { DesignSize } from "../designView";

export const EXPORT_SCALES = [1, 2, 3, 4] as const;
export type ExportScale = (typeof EXPORT_SCALES)[number];

/** Past these, a browser gives an empty picture or none at all. In pixels. */
const LONGEST_SIDE = 16_384;
const MOST_PIXELS = 8192 * 8192;

export const pixelsOf = ({ width, height }: DesignSize, scale: ExportScale): DesignSize => ({
  width: width * scale,
  height: height * scale,
});
export const fitsImage = (size: DesignSize, scale: ExportScale) => {
  const { width, height } = pixelsOf(size, scale);
  return Math.max(width, height) <= LONGEST_SIDE && width * height <= MOST_PIXELS;
};
/** Null when not even its own size fits. */
export const largestScale = (size: DesignSize): ExportScale | null =>
  EXPORT_SCALES.findLast((scale) => fitsImage(size, scale)) ?? null;

// What a system refuses in a name, what draws nothing, and what turns the reading direction around,
// which would show another end than the real one.
const NOT_IN_NAME = /[\\/:*?"<>|\p{C}\p{Zl}\p{Zp}]+/gu;
const LONGEST_NAME = 80;
/** `name` is the element's own, and `kind` what it is when it has none. */
export function exportFileName(
  name: string | null,
  kind: string,
  format: "png" | "svg",
  scale: ExportScale,
): string {
  const tidied = (name ?? "")
    .replace(NOT_IN_NAME, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+/, "");
  const kept = [...tidied]
    .slice(0, LONGEST_NAME)
    .join("")
    .replace(/[\s.]+$/, "");
  const times = format === "png" && scale > 1 ? `@${scale}x` : "";
  return `${kept === "" ? kind : kept}${times}.${format}`;
}

export const svgAddress = (svg: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Fails when the browser gives no picture, as one short of memory does. */
export async function paintPng(
  page: string,
  size: DesignSize,
  scale: ExportScale,
  background: string | null,
): Promise<Blob> {
  const image = new Image();
  image.src = svgAddress(page);
  await image.decode();
  const { width, height } = pixelsOf(size, scale);
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width, height });
  try {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) throw new Error("No canvas");
    // Past its own limit, a browser paints nothing and says nothing.
    context.fillRect(width - 1, height - 1, 1, 1);
    if (context.getImageData(width - 1, height - 1, 1, 1).data[3] !== 255) {
      throw new Error("The canvas is too large for this browser");
    }
    context.clearRect(0, 0, width, height);
    if (background !== null) {
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(image, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (blob === null) throw new Error("The browser gave no picture");
    return blob;
  } finally {
    // Gives the memory back now, not when the browser gets to it.
    Object.assign(canvas, { width: 0, height: 0 });
  }
}
