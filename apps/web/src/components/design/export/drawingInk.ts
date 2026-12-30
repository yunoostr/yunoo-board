/** Where the parts of a drawing leave something to see, and which of them do. */
import { isDesignGroup } from "@yunoo/shared/designElement";
import { isDesignNote } from "@yunoo/shared/designNotes";
import { designPathBounds } from "@yunoo/shared/designPath";
import { fittedRadii } from "@yunoo/shared/designShapes";

import {
  type DesignSpace,
  minus,
  PAGE_SPACE,
  placeIn,
  plus,
  spaceInside,
  turned,
  uprightAround,
} from "../designGeometry";
import { pathStrokeReach, strokeReach } from "../designOutline";
import {
  effectReach,
  effectsAround,
  effectsOf,
  effectStyle,
  isDesignBox,
  outsideOf,
  strokesOf,
} from "../designPaint";
import type { DesignNode } from "../designTree";
import { boundsOf, type DesignPoint, type DesignRect, grown } from "../designView";
import type { TextLayout } from "./textLayout";

/** What the browser says of the elements that it alone can measure. */
export interface Measured {
  readonly texts: ReadonlyMap<string, TextLayout>;
  readonly paths: ReadonlyMap<string, DesignRect>;
}

/** What an element itself covers, without what it holds, in its own space. */
function ownInk(node: DesignNode, { texts, paths }: Measured): ReadonlyArray<DesignRect> {
  const { element, box } = node;
  const { id, type, props } = element;
  const own = { x: 0, y: 0, width: box.width, height: box.height };
  switch (type) {
    case "text":
      return [
        ...(isDesignNote(element) ? [own] : []),
        ...(texts.get(id)?.pieces ?? []).map(({ ink }) => ink),
      ];
    case "path": {
      const path = paths.get(id);
      const widths = strokesOf(props.strokes).map(({ width }) => pathStrokeReach(width));
      const reach = Math.max(0, ...widths);
      return path === undefined ? [] : [grown(path, reach, reach)];
    }
    case "frame":
    case "rectangle":
    case "ellipse":
    case "image": {
      const outside = strokesOf(props.strokes).map(
        (stroke) => outsideOf(stroke) + stroke.width / 2,
      );
      const reach = Math.max(0, ...outside);
      return [grown(own, reach, reach)];
    }
    case "line":
    case "polygon":
    case "star": {
      const strokes = strokesOf(props.strokes).flatMap(({ width, style }) => {
        const points = strokeReach(node, width) ?? [];
        const reach = boundsOf(points.map((point) => ({ ...point, width: 0, height: 0 })));
        if (reach === null) return [];
        // The first and the last dot of a line go past its ends.
        const past = type === "line" && style === "dotted" ? width / 2 : 0;
        return [grown(reach, past, past)];
      });
      const curve = node.curve === undefined ? null : designPathBounds(node.curve);
      const widest = Math.max(0, ...strokesOf(props.strokes).map(({ width }) => width));
      return [own, ...(curve === null ? [] : [grown(curve, widest / 2, widest / 2)]), ...strokes];
    }
    default:
      return [];
  }
}

/** The same with its effects. `held` is what it holds, in its own space: a filter takes it along. */
function inkWithEffects(
  { element, box }: DesignNode,
  ink: ReadonlyArray<DesignRect>,
  held: ReadonlyArray<DesignRect> = [],
): ReadonlyArray<DesignRect> {
  const drawn = [...ink, ...held];
  const own = { x: 0, y: 0, width: box.width, height: box.height };
  return effectsAround(element, isDesignBox(element.type) ? [own] : drawn, drawn);
}

/** What an element covers with all it shows, each part as an upright rectangle on the page. */
export function inkOf(node: DesignNode, space: DesignSpace, measured: Measured): Array<DesignRect> {
  const { element, box, children, clips, mask } = node;
  if (element.props.hidden === true) return [];
  const inside = spaceInside(space, box);
  // A group's own box says what it turns around, not where it is seen.
  const own = isDesignGroup(element.type)
    ? mask === undefined
      ? []
      : [mask.bounds]
    : [{ x: 0, y: 0, width: box.width, height: box.height }];
  const ink = [...own, ...ownInk(node, measured)];
  // What a frame or a mask cuts is inside its own edge.
  const heldIn = (holder: DesignSpace) =>
    clips || mask !== undefined ? [] : children.flatMap((child) => inkOf(child, holder, measured));
  const hasEffects = effectsOf(element.props.effects).length > 0;
  return [
    ...(hasEffects ? inkWithEffects(node, ink, heldIn(PAGE_SPACE)) : ink).map((rect) =>
      uprightAround(placeIn(inside, { ...rect, rotation: 0 })),
    ),
    ...(hasEffects ? [] : heldIn(inside)),
  ];
}

/** A shape without hollows, its corners clockwise. */
type Region = ReadonlyArray<DesignPoint>;

const across = (from: DesignPoint, to: DesignPoint, point: DesignPoint) => {
  const [side, away] = [minus(to, from), minus(point, from)];
  return side.x * away.y - side.y * away.x;
};

/** The part of `region` that is in `other` too. */
const common = (region: Region, other: Region): Region =>
  other.reduce<Region>((left, corner, index) => {
    const from = other.at(index - 1)!;
    return left.flatMap((point, at) => {
      const before = left.at(at - 1)!;
      const [was, is] = [across(from, corner, before), across(from, corner, point)];
      const kept = is >= 0 ? [point] : [];
      if (was >= 0 === is >= 0) return kept;
      const step = minus(point, before);
      const share = was / (was - is);
      return [plus(before, { x: step.x * share, y: step.y * share }), ...kept];
    });
  }, region);

/** The region with `by` more units on every side. */
function widened(region: Region, by: number): Region {
  if (by === 0) return region;
  const corners = region.filter((point, index) => {
    const before = region.at(index - 1)!;
    return Math.hypot(point.x - before.x, point.y - before.y) > 1e-6;
  });
  const outOf = (from: DesignPoint, to: DesignPoint) => {
    const side = minus(to, from);
    const length = Math.hypot(side.x, side.y);
    return { x: side.y / length, y: -side.x / length };
  };
  return corners.map((point, index) => {
    const one = outOf(corners.at(index - 1)!, point);
    const other = outOf(point, corners[(index + 1) % corners.length]!);
    // Where the two sides meet once moved, held back at a corner that is nearly a needle.
    const share = by / Math.max(0.1, 1 + one.x * other.x + one.y * other.y);
    return plus(point, { x: (one.x + other.x) * share, y: (one.y + other.y) * share });
  });
}

const areaOf = (region: Region) =>
  region.reduce((sum, { x, y }, index) => {
    const before = region.at(index - 1)!;
    return sum + (before.x * y - x * before.y) / 2;
  }, 0);

/** How many straight sides stand for a round corner. */
const CORNER_SIDES = 8;
/** The edge a frame cuts at. Around its round corners, never inside: nothing that shows is lost. */
function edgeOf({ element, box }: DesignNode): Region {
  const { width, height } = box;
  const radii = fittedRadii(box, element.props.corners);
  return [
    { x: 0, y: 0, right: 1, down: 1 },
    { x: width, y: 0, right: -1, down: 1 },
    { x: width, y: height, right: -1, down: -1 },
    { x: 0, y: height, right: 1, down: -1 },
  ].flatMap(({ x, y, right, down }, index) => {
    const radius = radii[index]!;
    if (radius <= 0) return [{ x, y }];
    const middle = { x: x + right * radius, y: y + down * radius };
    const step = 90 / CORNER_SIDES;
    const out = radius / Math.cos((step * Math.PI) / 360);
    return Array.from({ length: CORNER_SIDES }, (_, side) =>
      plus(middle, turned({ x: -out, y: 0 }, 90 * index + step * (side + 0.5))),
    );
  });
}

const cornersOf = ({ x, y, width, height }: DesignRect): Region => [
  { x, y },
  { x: x + width, y },
  { x: x + width, y: y + height },
  { x, y: y + height },
];
const onPage = (region: Region, space: DesignSpace): Region =>
  region.map((point) => plus(turned(point, space.angle), space));

export interface ShownParts {
  /** The elements that leave something to see. One that only holds others is not among them. */
  readonly ids: ReadonlySet<string>;
  /** Whether a frame cuts a text that shows in part. */
  readonly isTextCut: boolean;
  /** Whether something blurs what is behind it, which only a browser draws. */
  readonly hasBlurBehind: boolean;
}

/** What every frame around an element leaves of it. */
interface Room {
  readonly region: Region;
  /** With what a blur or a shadow brings back in from past the edges. */
  readonly reached: Region;
}

/** In square units: less than this is what sums of turns leave. */
const NOTHING = 1e-3;
/** The share of its letters a line may lose and still be read whole. */
const WHOLE = 0.99;

/** What is left once every frame has cut what it holds, and without what is transparent. */
export function shownParts(drawing: DesignNode, measured: Measured): ShownParts {
  const ids = new Set<string>();
  let [isTextCut, hasBlurBehind] = [false, false];
  const visit = (node: DesignNode, space: DesignSpace, within: Room | null) => {
    const { element, box, children, clips, mask } = node;
    const { type, props } = element;
    const { hidden, opacity } = props;
    if (hidden === true || (typeof opacity === "number" && opacity <= 0)) return;
    const inside = spaceInside(space, box);
    const ink = ownInk(node, measured);
    const shareIn = (rect: DesignRect, region: Region | undefined) => {
      const whole = onPage(cornersOf(rect), inside);
      return { whole: areaOf(whole), left: areaOf(region ? common(whole, region) : whole) };
    };
    const seen = inkWithEffects(node, ink);
    if (seen.some((rect) => shareIn(rect, within?.reached).left > NOTHING)) {
      ids.add(element.id);
      hasBlurBehind ||= effectStyle(type, props.effects, "").backdropFilter !== undefined;
      isTextCut ||=
        type === "text" &&
        (measured.texts.get(element.id)?.pieces ?? []).some(({ ink: rect }) => {
          const { whole, left } = shareIn(rect, within?.region);
          return left < whole * WHOLE;
        });
    }
    const reach = effectReach(type, props);
    const around = within && { ...within, reached: widened(within.reached, reach) };
    // Around a mask, never inside: its own edge may have hollows.
    const cut = clips ? edgeOf(node) : mask === undefined ? null : cornersOf(mask.bounds);
    const edge = cut && onPage(cut, inside);
    const room =
      edge === null
        ? around
        : around === null
          ? { region: edge, reached: edge }
          : { region: common(edge, around.region), reached: common(edge, around.reached) };
    if (room !== null && areaOf(room.reached) <= NOTHING) return;
    for (const child of children) visit(child, inside, room);
  };
  visit(drawing, PAGE_SPACE, null);
  return { ids, isTextCut, hasBlurBehind };
}
