/** Where an image goes in its box, for the canvas and for the files an export makes alike. */
import type { DesignProps } from "@yunoo/contracts";

import { type DesignSettings, isSettings } from "../designPaint";
import type { DesignRect, DesignSize } from "../designView";

const FITS = ["cover", "contain", "stretch", "tile"] as const;
export type DesignImageFit = (typeof FITS)[number];
type Json = DesignProps[string] | undefined;

export const fitOf = (fit: Json): DesignImageFit => FITS.find((each) => each === fit) ?? "cover";

export const WHOLE_IMAGE: DesignRect = { x: 0, y: 0, width: 1, height: 1 };
const number = (value: Json, other: number) => (typeof value === "number" ? value : other);
/** The part of the image that is shown, in shares of it. All of it for one that leaves nothing. */
export function cropOf(crop: Json): DesignRect {
  if (!isSettings(crop)) return WHOLE_IMAGE;
  const { x, y, width, height } = crop;
  const [left, top] = [number(x, 0), number(y, 0)];
  const part = {
    x: left,
    y: top,
    width: Math.min(number(width, 1), 1 - left),
    height: Math.min(number(height, 1), 1 - top),
  };
  return part.width > 0 && part.height > 0 ? part : WHOLE_IMAGE;
}

export interface DesignImageLayout {
  /** The whole image, past the box where that cuts it. */
  readonly whole: DesignRect;
  /** The part that a crop leaves of it. */
  readonly shown: DesignRect;
}
/** In units, from the top left corner of the box. */
export function imageLayout(
  image: DesignSize,
  box: DesignSize,
  fit: DesignImageFit,
  crop: DesignRect = WHOLE_IMAGE,
): DesignImageLayout {
  const part = { width: image.width * crop.width, height: image.height * crop.height };
  const scales = [box.width / part.width, box.height / part.height] as const;
  const one = fit === "contain" ? Math.min(...scales) : fit === "tile" ? 1 : Math.max(...scales);
  const [across, down] = fit === "stretch" ? scales : [one, one];
  const size = { width: part.width * across, height: part.height * down };
  // Tiles start in the corner. Anything else is in the middle.
  const shown =
    fit === "tile"
      ? { x: 0, y: 0, ...size }
      : { x: (box.width - size.width) / 2, y: (box.height - size.height) / 2, ...size };
  const [width, height] = [image.width * across, image.height * down];
  return {
    shown,
    whole: { x: shown.x - crop.x * width, y: shown.y - crop.y * height, width, height },
  };
}

/** Whether the crop leaves room in the box, so what it cut would show there. */
export const showsCut = ({ shown, whole }: DesignImageLayout, box: DesignSize) =>
  (shown.width < whole.width - 0.001 || shown.height < whole.height - 0.001) &&
  (shown.width < box.width - 0.001 || shown.height < box.height - 0.001);

export const ADJUSTMENTS = ["brightness", "contrast", "saturation"] as const;
export type DesignAdjustment = (typeof ADJUSTMENTS)[number];
/** From -1 to 1, and 0 leaves the image as it is. */
export function adjustOf(adjust: Json): Readonly<Record<DesignAdjustment, number>> {
  const settings: DesignSettings = isSettings(adjust) ? adjust : {};
  return {
    brightness: number(settings.brightness, 0),
    contrast: number(settings.contrast, 0),
    saturation: number(settings.saturation, 0),
  };
}
const FUNCTIONS = {
  brightness: "brightness",
  contrast: "contrast",
  saturation: "saturate",
} as const;
export function adjustFilter(adjust: Json): string | undefined {
  const values = adjustOf(adjust);
  const changed = ADJUSTMENTS.filter((each) => values[each] !== 0);
  return changed.length === 0
    ? undefined
    : changed
        .map((each) => `${FUNCTIONS[each]}(${Math.round((1 + values[each]) * 1000) / 1000})`)
        .join(" ");
}
