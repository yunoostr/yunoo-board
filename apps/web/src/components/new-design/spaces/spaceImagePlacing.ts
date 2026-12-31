import {
  type Placing,
  placingIn,
  SPACE_IMAGE_EDGE,
} from "@yunoo/client-runtime/space-image-placing";

export {
  CENTERED,
  type PictureSize,
  SPACE_IMAGE_MAX_ZOOM as MAX_ZOOM,
} from "@yunoo/client-runtime/space-image-placing";

/** Edge of the frame, in px on screen. */
export const FRAME = 224;

export const { shownSize, moved, zoomed, framed } = placingIn(FRAME);

/** What the frame shows, as the data URL of a square image; null when it cannot be drawn. */
export function keptImage(image: HTMLImageElement, placing: Placing): string | null {
  const { x, y, edge } = framed(
    { width: image.naturalWidth, height: image.naturalHeight },
    placing,
  );
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(SPACE_IMAGE_EDGE, Math.max(1, Math.round(edge)));
  const context = canvas.getContext("2d");
  if (context === null) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, x, y, edge, edge, 0, 0, canvas.width, canvas.height);
  // A browser that cannot write a WebP gives a PNG, which the server takes too.
  return canvas.toDataURL("image/webp", 0.92);
}
