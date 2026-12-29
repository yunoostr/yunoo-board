import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { compareDesignSiblings, placeDesignElements } from "@yunoo/shared/designOrder";

import { randomUUID } from "~/lib/utils";

import { runsOf } from "./designText";

/** The one color of an element, as the panel shows and changes it. */
export interface DesignColor {
  /** `#rrggbb`, with two more digits when it is see-through. Null when it has none. */
  readonly color: string | null;
  /** Parts of a text have colors of their own. */
  readonly isMixed: boolean;
  /** The settings that give it another one. */
  readonly settingsFor: (color: string) => DesignProps;
}

/**
 * The front fill, or the front stroke of a line. Null for what has no color, and when a gradient or
 * an image is in front: this version cannot change it.
 */
export function colorOf({ type, props }: DesignElement): DesignColor | null {
  if (
    !["frame", "rectangle", "ellipse", "polygon", "star", "path", "line", "text"].includes(type)
  ) {
    return null;
  }
  const isLine = type === "line";
  const list = isLine ? props.strokes : props.fills;
  const entries = Object.entries(
    typeof list === "object" && list !== null && !Array.isArray(list) ? (list as DesignProps) : {},
  )
    .flatMap(([id, entry]) =>
      typeof entry === "object" &&
      entry !== null &&
      "order" in entry &&
      typeof entry.order === "string"
        ? [{ id, order: entry.order, entry: entry as DesignProps }]
        : [],
    )
    .sort(compareDesignSiblings);
  const front = entries.findLast(({ entry }) => entry.hidden !== true);
  if (front !== undefined && !isLine && front.entry.kind !== "solid") return null;
  const own = type === "text" ? runsOf(props).filter(({ settings }) => "color" in settings) : [];
  // A text without a color is black, and says so.
  const color =
    typeof front?.entry.color === "string" ? front.entry.color : type === "text" ? "#000000" : null;
  const settingsFor = (next: string): DesignProps => {
    const id = front?.id ?? (entries.some((entry) => entry.id === "base") ? randomUUID() : "base");
    const order = placeDesignElements(entries, entries.length).orders[0]!;
    const added = { order, ...(isLine ? { width: 2 } : { kind: "solid" }) };
    return {
      [isLine ? "strokes" : "fills"]: { [id]: { ...(front === undefined && added), color: next } },
      ...(own.length > 0 && {
        runs: Object.fromEntries(own.map((run) => [run.id, { color: null }])),
      }),
    };
  };
  return { color, isMixed: own.some(({ settings }) => settings.color !== color), settingsFor };
}

/** What was typed as a color, or null when it is none: `#fa0`, `ffaa00`, `#ffaa0080`. */
export function readColor(text: string): string | null {
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text.trim())?.[1];
  if (digits === undefined) return null;
  const long = digits.length === 3 ? digits.replace(/./g, "$&$&") : digits;
  return `#${long.toLowerCase()}`;
}
