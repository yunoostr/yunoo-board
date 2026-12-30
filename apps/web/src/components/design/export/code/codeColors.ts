/**
 * The saved colors of a design in its code: each is a variable with its name, written once on the
 * outermost tag, and again on a frame that shows the other of its two values.
 */
import type { DesignProps } from "@yunoo/contracts";
import { type DesignColorMode, followedColors, savedColorIn } from "@yunoo/shared/designLibrary";

import { isSettings } from "../../designPaint";
import type { DesignNode } from "../../designTree";
import { savedName } from "../../library/designLibrary";

/** Which lists of an element give a setting of its style its colors. */
const SOURCES: Readonly<Record<string, ReadonlyArray<string>>> = {
  background: ["fills"],
  "background-image": ["fills"],
  color: ["fills", "runs"],
  fill: ["fills"],
  "stop-color": ["fills"],
  outline: ["strokes"],
  stroke: ["strokes"],
  "box-shadow": ["effects"],
  filter: ["effects"],
};
const COLOR = /#[0-9a-f]{6}\b|\brgba\((\d+), (\d+), (\d+), ([\d.]+)\)/g;
const hex = (part: string) => Number(part).toString(16).padStart(2, "0");

/** The id of what `color` follows in `value`, an entry or a list of them. */
function idIn(value: DesignProps[string] | undefined, color: string): string | null {
  if (!isSettings(value) || value.hidden === true) return null;
  const { color: said, colorId } = value;
  if (
    typeof said === "string" &&
    typeof colorId === "string" &&
    said.slice(0, 7).toLowerCase() === color
  ) {
    return colorId;
  }
  for (const inside of Object.values(value)) {
    const found = idIn(inside, color);
    if (found !== null) return found;
  }
  return null;
}

/** A name that CSS reads as it is, in any alphabet. */
const variableName = (name: string) =>
  [
    ...name
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()
      .replaceAll(" ", "-"),
  ]
    .slice(0, 40)
    .join("") || "color";

const modeSaid = ({ element: { type, props } }: DesignNode): DesignColorMode | null =>
  type === "frame" && (props.colorMode === "light" || props.colorMode === "dark")
    ? props.colorMode
    : null;

/** How `node` shows the saved colors, from what it says or from what follows one in it. */
function modeOf(node: DesignNode): DesignColorMode | null {
  const known = modeSaid(node) ?? followedColors(node.element)?.mode;
  if (known !== undefined) return known;
  for (const child of node.children) {
    const mode = modeSaid(child) === null ? modeOf(child) : null;
    if (mode !== null) return mode;
  }
  return null;
}

export interface CodeColors {
  /** What the outermost tag says of each. */
  readonly variables: ReadonlyMap<string, string>;
  /** What a frame inside says again. */
  readonly changedBy: (node: DesignNode) => ReadonlyMap<string, string>;
  /** A setting of the style of `node`, with the names of the colors it follows. */
  readonly named: (node: DesignNode, setting: string, value: string) => string;
}

export function codeColors(top: DesignNode, isSeen: (node: DesignNode) => boolean): CodeColors {
  const names = new Map<string, string>();
  const variables = new Map<string, string>();
  const changed = new Map<DesignNode, ReadonlyMap<string, string>>();
  const values = new Map<string, Readonly<Record<DesignColorMode, string>>>();
  const collect = (node: DesignNode) => {
    if (!isSeen(node)) return;
    for (const saved of followedColors(node.element)?.colors ?? []) {
      if (names.has(saved.id)) continue;
      const name = `--${variableName(savedName(saved) ?? "")}`;
      let own = name;
      for (let number = 2; values.has(own); number++) own = `${name}-${number}`;
      names.set(saved.id, own);
      values.set(own, { light: savedColorIn(saved, "light"), dark: savedColorIn(saved, "dark") });
    }
    node.children.forEach(collect);
  };
  collect(top);
  const topMode = modeOf(top) ?? "light";
  for (const [name, value] of values) variables.set(name, value[topMode]);
  const compare = (node: DesignNode, around: DesignColorMode) => {
    const mode = modeSaid(node) ?? around;
    if (mode !== around) {
      const others = [...values].filter(([, value]) => value.light !== value.dark);
      changed.set(node, new Map(others.map(([name, value]) => [name, value[mode]])));
    }
    for (const child of node.children) compare(child, mode);
  };
  compare(top, topMode);

  return {
    variables,
    changedBy: (node) => changed.get(node) ?? new Map(),
    named: ({ element }, setting, value) => {
      const lists = SOURCES[setting];
      if (lists === undefined || followedColors(element) === null) return value;
      return value.replace(
        COLOR,
        (color, red?: string, green?: string, blue?: string, alpha?: string) => {
          const isWhole = red === undefined;
          const whole = isWhole ? color : `#${hex(red)}${hex(green!)}${hex(blue!)}`;
          const name = lists
            .map((list) => names.get(idIn(element.props[list], whole) ?? ""))
            .find((each) => each !== undefined);
          if (name === undefined) return color;
          const share = Math.round(Number(alpha) * 10_000) / 100;
          return isWhole
            ? `var(${name})`
            : `color-mix(in srgb, var(${name}) ${share}%, transparent)`;
        },
      );
    },
  };
}
