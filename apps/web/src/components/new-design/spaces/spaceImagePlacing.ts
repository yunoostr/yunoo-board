// Where a picture sits behind the frame that becomes a space's image. The frame is always full: a
// picture never gets smaller than it, nor moves away from one of its sides.

/** Edge of the frame, in px on screen. */
export const FRAME = 224;
export const MAX_ZOOM = 4;
/** Edge of the image kept, in px: sharp at the largest size a space is drawn, with room to grow. */
const KEPT_EDGE = 512;

export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

export interface Placing {
  /** From the middle of the frame to the middle of the picture, in px on screen. */
  readonly x: number;
  readonly y: number;
  /** 1 is the smallest that fills the frame. */
  readonly zoom: number;
}

export const CENTERED: Placing = { x: 0, y: 0, zoom: 1 };

const within = (value: number, most: number) => Math.max(-most, Math.min(most, value));

/** The size of the picture on screen. */
export function shownSize({ width, height }: PictureSize, zoom: number): PictureSize {
  const scale = (FRAME / Math.min(width, height)) * zoom;
  return { width: width * scale, height: height * scale };
}

function filling(picture: PictureSize, { x, y, zoom }: Placing): Placing {
  const { width, height } = shownSize(picture, zoom);
  return {
    x: within(x, Math.max(0, width - FRAME) / 2),
    y: within(y, Math.max(0, height - FRAME) / 2),
    zoom,
  };
}

export const moved = (picture: PictureSize, placing: Placing, x: number, y: number): Placing =>
  filling(picture, { ...placing, x: placing.x + x, y: placing.y + y });

/** Grows or shrinks the picture around the middle of the frame. */
export function zoomed(picture: PictureSize, placing: Placing, asked: number): Placing {
  const zoom = Math.max(1, Math.min(MAX_ZOOM, asked));
  const by = zoom / placing.zoom;
  return filling(picture, { x: placing.x * by, y: placing.y * by, zoom });
}

/** The square of the picture seen in the frame, in its own pixels. */
export function framed(picture: PictureSize, placing: Placing) {
  const { x, y, zoom } = filling(picture, placing);
  const scale = shownSize(picture, zoom).width / picture.width;
  const edge = Math.min(FRAME / scale, picture.width, picture.height);
  const start = (length: number, offset: number) =>
    Math.max(0, Math.min(length - edge, (length - edge) / 2 - offset / scale));
  return { x: start(picture.width, x), y: start(picture.height, y), edge };
}

/** What the frame shows, as the data URL of a square image; null when it cannot be drawn. */
export function keptImage(image: HTMLImageElement, placing: Placing): string | null {
  const { x, y, edge } = framed(
    { width: image.naturalWidth, height: image.naturalHeight },
    placing,
  );
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(KEPT_EDGE, Math.max(1, Math.round(edge)));
  const context = canvas.getContext("2d");
  if (context === null) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, x, y, edge, edge, 0, 0, canvas.width, canvas.height);
  // A browser that cannot write a WebP gives a PNG, which the server takes too.
  return canvas.toDataURL("image/webp", 0.92);
}
