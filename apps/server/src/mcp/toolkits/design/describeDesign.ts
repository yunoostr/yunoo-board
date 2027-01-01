/**
 * What a bot is told of an element, beside its picture or instead of it: where the element is and what
 * seems wrong with it. With a picture come the sizes that the browser gave. Without one, those that
 * depend on a text are estimates.
 */
import type { DesignElement } from "@yunoo/contracts";
import { isAttachedLine, isInDesignFlow, isRoutedLine } from "@yunoo/shared/designArrows";
import { DESIGN_COPY, isDesignCopy } from "@yunoo/shared/designCopies";
import { isDesignGroup } from "@yunoo/shared/designElement";
import { autoLayoutOf } from "@yunoo/shared/designLayout";
import { maskShapeOf } from "@yunoo/shared/designMask";
import type { DesignLookBox } from "@yunoo/shared/designLook";
import { designLinkOf, isDesignScreen } from "@yunoo/shared/designScreens";

import type { DesignPicture } from "../../../design/picture/DesignPictures.ts";
import { missingFonts } from "./botSettings.ts";
import { placesOf } from "./designPlaces.ts";
import { boxOf, type DesignTree, joinsOf, quoted, shown, sizeShown, textOf } from "./designTree.ts";
import { isObject } from "./json.ts";
import { withEstimate } from "./textSizes.ts";

const MAX_PROBLEMS = 20;
/** Each is compared with those around it, so a crowded page takes long. */
const MAX_CHECKED = 1000;
const DEFAULT_FONT_SIZE = 16;
/** Narrow for a usual font, so a text said not to fit almost never does. */
const CHARACTER_WIDTH = 0.42;
/** Under it, large text is hard to read too (WCAG 2). */
const LOWEST_CONTRAST = 3;

/** What a bot calls it. */
const typeOf = (element: DesignElement) => (isDesignCopy(element) ? DESIGN_COPY : element.type);
const nameOf = (element: DesignElement) =>
  typeof element.props.name === "string"
    ? `${quoted(element.props.name)} (${element.id})`
    : `the ${typeOf(element)} ${element.id}`;

/** Whether the element places what it holds itself, whatever their x and y. */
const laysOut = (element: DesignElement) => autoLayoutOf(element) !== null;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Its box in what holds it, when its settings alone decide it. */
const fixedBox = (element: DesignElement, parent: DesignElement | undefined): Box | undefined => {
  const { x, y, width, height } = boxOf(element);
  const { rotation, sizing } = element.props;
  const isFixed =
    parent !== undefined &&
    !laysOut(parent) &&
    !isRoutedLine(element) &&
    (rotation === undefined || rotation === 0) &&
    (!isObject(sizing) ||
      ((sizing.horizontal ?? "fixed") === "fixed" && (sizing.vertical ?? "fixed") === "fixed"));
  return isFixed && width !== undefined && height !== undefined
    ? { x, y, width, height }
    : undefined;
};

/** Where elements are, each in what holds it. */
interface Places {
  /** Undefined for what is turned, for a line that hangs on others, and where nobody knows. */
  readonly boxOf: (element: DesignElement) => Box | undefined;
  /** How far off the place of an element may be. */
  readonly slack: (element: DesignElement) => number;
  /** How high the lines of a text are together, when a browser said so. */
  readonly linesOf: (element: DesignElement) => number | undefined;
}

const isStraight = (element: DesignElement) =>
  !isRoutedLine(element) && (element.props.rotation === undefined || element.props.rotation === 0);

const measuredPlaces = (boxes: ReadonlyMap<string, DesignLookBox>): Places => ({
  boxOf: (element) => (isStraight(element) ? boxes.get(element.id) : undefined),
  slack: () => 0.5,
  linesOf: ({ id }) => boxes.get(id)?.lines,
});

/** From the settings, and from what the layout of a frame makes of them. */
const settingsPlaces = (tree: DesignTree): Places => {
  const places = placesOf(tree);
  const holdsGuess = (element: DesignElement): boolean =>
    places.guessed.has(element.id) || tree.childrenOf(element.id).some(holdsGuess);
  const known = new Map<string, boolean>();
  const isGuessed = (frame: DesignElement) => {
    const guessed = known.get(frame.id) ?? holdsGuess(frame);
    known.set(frame.id, guessed);
    return guessed;
  };
  /** The outermost of the frames that place each other, `element` included. */
  const frameOf = (element: DesignElement): DesignElement | undefined => {
    const parent = parentOf(tree, element);
    const isPlaced = parent !== undefined && laysOut(parent) && isInDesignFlow(element);
    return (isPlaced ? frameOf(parent) : undefined) ?? (laysOut(element) ? element : parent);
  };
  const box = (element: DesignElement): Box | undefined => {
    if (!isStraight(element)) return undefined;
    const parent = parentOf(tree, element);
    if (parent !== undefined && laysOut(parent)) {
      return isInDesignFlow(element) ? places.within(parent).get(element.id) : undefined;
    }
    const own = laysOut(element) ? places.within(element).get(element.id) : undefined;
    const { x, y } = boxOf(element);
    return own === undefined
      ? fixedBox(withEstimate(element), parent)
      : { x, y, width: own.width, height: own.height };
  };
  const size = ({ props }: DesignElement) =>
    typeof props.fontSize === "number" ? props.fontSize : DEFAULT_FONT_SIZE;
  return {
    boxOf: box,
    linesOf: () => undefined,
    // An estimate has to be past by more than a letter to say something, and one that several texts
    // have a part in by more than that.
    slack: (element) => {
      const parent = parentOf(tree, element);
      if (laysOut(element) || (parent !== undefined && laysOut(parent))) {
        // Works out the layout, which says what was guessed for it.
        const { width = 0, height = 0 } = box(element) ?? {};
        const frame = frameOf(element);
        return frame !== undefined && isGuessed(frame)
          ? Math.max(size(element), Math.max(width, height) / 10)
          : 0.5;
      }
      return withEstimate(element) === element ? 0.5 : size(element);
    },
  };
};

const isSeen = ({ props }: DesignElement) => props.hidden !== true && props.opacity !== 0;

/** The one opaque color an element is filled with. */
const plainColor = ({ props }: DesignElement) => {
  if (!isObject(props.fills) || (props.opacity !== undefined && props.opacity !== 1)) return;
  const fills = Object.values(props.fills).filter((fill) => isObject(fill) && fill.hidden !== true);
  const fill = fills[0];
  return fills.length === 1 &&
    isObject(fill) &&
    fill.kind === "solid" &&
    (fill.opacity === undefined || fill.opacity === 1) &&
    typeof fill.color === "string" &&
    fill.color.length === 7
    ? fill.color
    : undefined;
};

const luminance = (color: string) => {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
    const share = Number.parseInt(color.slice(at, at + 2), 16) / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
const contrast = (one: string, other: string) => {
  const [low, high] = [luminance(one), luminance(other)].toSorted((left, right) => left - right);
  return (high! + 0.05) / (low! + 0.05);
};

const holds = (outer: Box, inner: Box) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

/** The plain color right behind an element; undefined when it is something else, or not known. */
const colorBehind = (
  tree: DesignTree,
  places: Places,
  element: DesignElement,
): string | undefined => {
  if (typeof element.props.note === "string") return element.props.note;
  let at = element;
  let box = places.boxOf(element);
  while (box !== undefined) {
    const parent = parentOf(tree, at);
    if (parent === undefined) return;
    const siblings = tree.childrenOf(parent.id);
    const under = siblings.slice(0, siblings.indexOf(at)).toReversed();
    for (const sibling of under) {
      if (!isSeen(sibling) || isRoutedLine(sibling)) continue;
      const other = places.boxOf(sibling);
      const isApart =
        other !== undefined &&
        (other.x >= box.x + box.width ||
          other.y >= box.y + box.height ||
          other.x + other.width <= box.x ||
          other.y + other.height <= box.y);
      if (isApart) continue;
      return sibling.type === "rectangle" && other !== undefined && holds(other, box)
        ? plainColor(sibling)
        : undefined;
    }
    if (parent.type === "frame" && parent.props.fills !== undefined) return plainColor(parent);
    const outer = places.boxOf(parent);
    if (outer === undefined) return;
    const { width, height } = box;
    box = { x: box.x + outer.x, y: box.y + outer.y, width, height };
    at = parent;
  }
  return undefined;
};

const parentOf = (tree: DesignTree, { parentId }: DesignElement) =>
  parentId === null ? undefined : tree.get(parentId);

const pageAround = (tree: DesignTree, element: DesignElement): DesignElement => {
  const parent = parentOf(tree, element);
  return parent === undefined ? element : pageAround(tree, parent);
};
/** Whether a trial of the page of `element` can open `other`. */
const isScreenBeside = (tree: DesignTree, element: DesignElement, other: DesignElement) =>
  isDesignScreen(other) && other.parentId === pageAround(tree, element).id;

const SHAPES: ReadonlyArray<string> = [
  "rectangle",
  "ellipse",
  "polygon",
  "star",
  "path",
  "line",
  "combination",
];

const problemsOf = (
  tree: DesignTree,
  places: Places,
  element: DesignElement,
): ReadonlyArray<string> => {
  const { type, props } = element;
  const parent = parentOf(tree, element);
  const name = nameOf(element);
  const found: Array<string> = [];
  if (type === "page") return found;
  if (!isSeen(element))
    return [`${name} is ${props.hidden === true ? "hidden" : "fully see-through"}.`];
  const { width, height } = boxOf(element);
  const box = places.boxOf(element);
  const text = type === "text" ? textOf(props) : "";
  const link = designLinkOf(props);
  const opened = link === null ? undefined : tree.get(link.to);
  if (link !== null && (opened === undefined || !isScreenBeside(tree, element, opened))) {
    found.push(
      `${name} links to ${quoted(link.to)}, which is not a frame that its page itself holds: a tap opens nothing.`,
    );
  }
  if (type === "text" && text.trim() === "") found.push(`${name} has no text.`);
  for (const font of type === "text" ? new Set(missingFonts(props)) : []) {
    found.push(`${name} names a font that is not there, ${quoted(font)}: Inter is shown instead.`);
  }
  if (parent !== undefined && !laysOut(parent) && props.sizing === undefined) {
    const isEmpty =
      type === "text"
        ? props.grow !== "width" && !width
        : type === "line"
          ? !width && !isAttachedLine(element)
          : type === "path"
            ? !width && !height
            : !isDesignGroup(type) && (!width || !height);
    if (isEmpty) found.push(`${name} has no size: set its width and height.`);
  }
  if (type === "combination" && tree.childrenOf(element.id).length === 0) {
    found.push(`${name} holds no shape: nothing of it shows.`);
  }
  const siblings = parent?.type === "mask" ? tree.childrenOf(parent.id) : [];
  if (type === "mask") {
    const shape = maskShapeOf(tree.childrenOf(element.id));
    if (shape === undefined || shape.props.hidden === true) {
      found.push(`${name} holds no shape that shows: nothing is cut.`);
    }
  }
  if (
    SHAPES.includes(type) &&
    // The combination around them has the colors, and the shape of a mask is not drawn.
    parent?.type !== "combination" &&
    maskShapeOf(siblings) !== element &&
    [props.fills, props.strokes].every((list) => !isObject(list) || Object.keys(list).length === 0)
  ) {
    found.push(`${name} has neither fill nor stroke: nothing of it shows.`);
  }
  if (type === "path" && !props.data) found.push(`${name} has no data: nothing of it shows.`);
  if (type === "image" && props.asset === undefined) found.push(`${name} has no image in it.`);

  if (box !== undefined && parent !== undefined && parent.type === "frame") {
    const outer = places.boxOf(parent) ?? boxOf(parent);
    const past = [
      ["left", -box.x],
      ["top", -box.y],
      ["right", outer.width === undefined ? 0 : box.x + box.width - outer.width],
      ["bottom", outer.height === undefined ? 0 : box.y + box.height - outer.height],
    ] as const;
    const least = Math.max(places.slack(element), places.slack(parent));
    const isEstimated = least > 0.5;
    for (const [edge, by] of past) {
      if (by > least) {
        found.push(
          `${name} goes ${isEstimated ? `about ${shown(Math.round(by))}` : shown(by)} past the ${edge} edge of ${nameOf(parent)}${parent.props.overflow === true ? "" : ", where it is cut"}.`,
        );
      }
    }
  }
  const lines = type === "text" ? places.linesOf(element) : undefined;
  if (lines !== undefined && box !== undefined) {
    if (lines > box.height + 1) {
      found.push(`${name} needs ${shown(lines)} of height, and has ${shown(box.height)}.`);
    }
  } else if (type === "text" && box !== undefined && box.width > 0 && props.grow !== "width") {
    const size = typeof props.fontSize === "number" ? props.fontSize : DEFAULT_FONT_SIZE;
    const lineHeight = typeof props.lineHeight === "number" ? props.lineHeight : 1.2;
    const count = text
      .split("\n")
      .reduce(
        (sum, line) =>
          sum + Math.max(1, Math.ceil((line.length * size * CHARACTER_WIDTH) / box.width)),
        0,
      );
    const needed = count * size * lineHeight;
    if (props.grow !== "height" && needed > box.height + size * 0.5) {
      found.push(
        `${name} needs about ${shown(Math.round(needed))} of height for ${count} ${count === 1 ? "line" : "lines"}, and has ${shown(box.height)}.`,
      );
    }
  }
  const color = type === "text" ? plainColor(element) : undefined;
  const behind = color === undefined ? undefined : colorBehind(tree, places, element);
  if (color !== undefined && behind !== undefined && contrast(color, behind) < LOWEST_CONTRAST) {
    found.push(
      `${name} is hard to read: ${color} on ${behind}, a contrast of ${contrast(color, behind).toFixed(1)}.`,
    );
  }
  return found;
};

export const describeDesign = (
  tree: DesignTree,
  element: DesignElement,
  picture: DesignPicture,
): string => {
  const places = "boxes" in picture ? measuredPlaces(picture.boxes) : settingsPlaces(tree);
  const parent = parentOf(tree, element);
  const { x, y } = boxOf(element);
  const inside = tree.insideOf(element.id);
  const problems: Array<string> = [];
  let more = 0;
  let checked = 0;
  let isPartial = false;
  const look = (each: DesignElement) => {
    if (checked === MAX_CHECKED) {
      isPartial = true;
      return;
    }
    checked++;
    for (const problem of problemsOf(tree, places, each)) {
      if (problems.length < MAX_PROBLEMS) problems.push(problem);
      else more++;
    }
    // What a hidden element holds is hidden with it.
    if (isSeen(each)) for (const child of tree.childrenOf(each.id)) look(child);
  };
  look(element);
  const measured = isAttachedLine(element) ? undefined : sizeShown(element, autoLayoutOf(parent));
  const size = measured === undefined ? "" : `, ${measured}`;
  const siblings = parent === undefined ? [] : tree.childrenOf(parent.id);
  const place =
    parent === undefined
      ? ""
      : laysOut(parent) && isInDesignFlow(element)
        ? `, number ${siblings.indexOf(element) + 1} of ${siblings.length} in ${nameOf(parent)}, which places it itself`
        : `, ${isAttachedLine(element) ? joinsOf(tree, element) : `at ${shown(x)},${shown(y)}`} in ${nameOf(parent)}`;
  return [
    "boxes" in picture
      ? `The picture is what the user sees${picture.scale < 1 ? `, at ${shown(picture.scale * 100)}% of its size: look at an element in it to see more` : ""}.`
      : `No picture, only this description: sizes of text are estimates. ${picture.missing}`,
    `${nameOf(element)}: ${typeOf(element)}${size}${place}${inside === undefined ? "" : `, holds ${inside.count}`}.`,
    ...(problems.length === 0
      ? [
          "No problem found with sizes, edges, text that does not fit or plain colors. The rest was not checked.",
        ]
      : ["To check:", ...problems.map((problem) => `- ${problem}`)]),
    ...(more === 0 ? [] : [`- And ${more} more.`]),
    ...(isPartial
      ? [`Only the first ${MAX_CHECKED} elements were checked: look at a smaller one for the rest.`]
      : []),
  ].join("\n");
};
