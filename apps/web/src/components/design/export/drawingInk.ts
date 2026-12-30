/** Where the parts of a drawing leave something to see, and which of them do. */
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
import { boxStroke, cornerRadii, fittedRadii, strokeOutset, strokesOf } from "../designPaint";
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
      return (texts.get(id)?.pieces ?? []).map(({ ink }) => ink);
    case "path": {
      const path = paths.get(id);
      const widths = strokesOf(props.strokes).map(({ width }) => pathStrokeReach(width));
      const reach = Math.max(0, ...widths);
      return path === undefined ? [] : [grown(path, reach, reach)];
    }
    case "frame":
    case "rectangle":
    case "ellipse": {
      const stroke = boxStroke(props.strokes);
      const reach = stroke === undefined ? 0 : Math.max(0, strokeOutset(stroke));
      return [grown(own, reach, reach)];
    }
    case "line":
    case "polygon":
    case "star": {
      const points = strokesOf(props.strokes).flatMap(
        ({ width }) => strokeReach(node, width) ?? [],
      );
      const reach = boundsOf(points.map((point) => ({ ...point, width: 0, height: 0 })));
      return reach === null ? [own] : [own, reach];
    }
    default:
      return [];
  }
}

/** What an element covers with all it shows, each part as an upright rectangle on the page. */
export function inkOf(node: DesignNode, space: DesignSpace, measured: Measured): Array<DesignRect> {
  const { element, box, children, clips } = node;
  if (element.props.hidden === true) return [];
  const inside = spaceInside(space, box);
  // A group's own box says what it turns around, not where it is seen.
  const own =
    element.type === "group" ? [] : [{ x: 0, y: 0, width: box.width, height: box.height }];
  return [
    ...[...own, ...ownInk(node, measured)].map((rect) =>
      uprightAround(placeIn(inside, { ...rect, rotation: 0 })),
    ),
    // What a frame cuts is inside its own box.
    ...(clips ? [] : children.flatMap((child) => inkOf(child, inside, measured))),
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
  const radii = fittedRadii(box, cornerRadii(element.props.corners) ?? []);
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
}

/** In square units: less than this is what sums of turns leave. */
const NOTHING = 1e-3;
/** The share of its letters a line may lose and still be read whole. */
const WHOLE = 0.99;

/** What is left once every frame has cut what it holds, and without what is transparent. */
export function shownParts(drawing: DesignNode, measured: Measured): ShownParts {
  const ids = new Set<string>();
  let isTextCut = false;
  const visit = (node: DesignNode, space: DesignSpace, within: Region | null) => {
    const { element, box, children, clips } = node;
    const { hidden, opacity } = element.props;
    if (hidden === true || (typeof opacity === "number" && opacity <= 0)) return;
    const inside = spaceInside(space, box);
    const inks = ownInk(node, measured).map((rect) => {
      const whole = onPage(cornersOf(rect), inside);
      return {
        whole: areaOf(whole),
        left: areaOf(within === null ? whole : common(whole, within)),
      };
    });
    if (inks.some(({ left }) => left > NOTHING)) {
      ids.add(element.id);
      isTextCut ||= element.type === "text" && inks.some(({ whole, left }) => left < whole * WHOLE);
    }
    const edge = clips ? onPage(edgeOf(node), inside) : null;
    const room = edge === null || within === null ? (edge ?? within) : common(edge, within);
    if (room !== null && areaOf(room) <= NOTHING) return;
    for (const child of children) visit(child, inside, room);
  };
  visit(drawing, PAGE_SPACE, null);
  return { ids, isTextCut };
}
