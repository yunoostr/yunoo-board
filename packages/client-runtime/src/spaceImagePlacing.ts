// Where a picture sits behind the frame that becomes a space's image. The frame is always full: a
// picture never gets smaller than it, nor moves away from one of its sides.

export const SPACE_IMAGE_MAX_ZOOM = 4;
/** Edge of the image kept, in px: sharp at the largest size a space is drawn, with room to grow. */
export const SPACE_IMAGE_EDGE = 512;

export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

export interface Placing {
  /** From the middle of the frame to the middle of the picture, as drawn on screen. */
  readonly x: number;
  readonly y: number;
  /** 1 is the smallest that fills the frame. */
  readonly zoom: number;
}

export const CENTERED: Placing = { x: 0, y: 0, zoom: 1 };

const within = (value: number, most: number) => Math.max(-most, Math.min(most, value));

/** Places pictures in a frame with this edge on screen. */
export function placingIn(frame: number) {
  /** The size of the picture on screen. */
  const shownSize = ({ width, height }: PictureSize, zoom: number): PictureSize => {
    const scale = (frame / Math.min(width, height)) * zoom;
    return { width: width * scale, height: height * scale };
  };

  const filling = (picture: PictureSize, { x, y, zoom }: Placing): Placing => {
    const { width, height } = shownSize(picture, zoom);
    return {
      x: within(x, Math.max(0, width - frame) / 2),
      y: within(y, Math.max(0, height - frame) / 2),
      zoom,
    };
  };

  return {
    shownSize,
    moved: (picture: PictureSize, placing: Placing, x: number, y: number): Placing =>
      filling(picture, { ...placing, x: placing.x + x, y: placing.y + y }),
    /** Grows or shrinks the picture around the middle of the frame. */
    zoomed: (picture: PictureSize, placing: Placing, asked: number): Placing => {
      const zoom = Math.max(1, Math.min(SPACE_IMAGE_MAX_ZOOM, asked));
      const by = zoom / placing.zoom;
      return filling(picture, { x: placing.x * by, y: placing.y * by, zoom });
    },
    /** The square of the picture seen in the frame, in its own pixels. */
    framed: (picture: PictureSize, placing: Placing) => {
      const { x, y, zoom } = filling(picture, placing);
      const scale = shownSize(picture, zoom).width / picture.width;
      const edge = Math.min(frame / scale, picture.width, picture.height);
      const start = (length: number, offset: number) =>
        Math.max(0, Math.min(length - edge, (length - edge) / 2 - offset / scale));
      return { x: start(picture.width, x), y: start(picture.height, y), edge };
    },
  };
}
