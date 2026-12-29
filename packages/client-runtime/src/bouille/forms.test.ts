import { BOT_ACCESSORIES, BOT_COLORS, BOT_SHAPES } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { BOUILLE_STATES, type BouilleShape, type BouilleState } from "./drawing.ts";
import { blendedAnchors, drawFigure, figureBadge, restingBody } from "./figure.ts";
import { FORM_POSES } from "./forms.ts";

type Point = readonly [x: number, y: number];
type Box = { left: number; top: number; right: number; bottom: number };

/** One size per level of detail: no gleam, no fine shapes, everything, smaller badge. */
const SIZES = [20, 24, 36, 48];

const mixPoints = (a: Point, b: Point, t: number): Point => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];

/** Points along a path. Of an arc, only its two ends. */
const pathPoints = (d: string) => {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)/g)!;
  const points: Array<Point> = [];
  let at: Point = [0, 0];
  let start = at;
  let control = at;
  let command = "";
  let i = 0;
  const number = () => Number(tokens[i++]);
  const point = (): Point =>
    command === command.toLowerCase() ? [at[0] + number(), at[1] + number()] : [number(), number()];
  const mirrored = (): Point => [2 * at[0] - control[0], 2 * at[1] - control[1]];
  const cubic = (b: Point, c: Point, end: Point) => {
    for (let k = 0; k <= 12; k++) {
      const t = k / 12;
      const middle = mixPoints(b, c, t);
      const first = mixPoints(mixPoints(at, b, t), middle, t);
      points.push(mixPoints(first, mixPoints(middle, mixPoints(c, end, t), t), t));
    }
    control = c;
    at = end;
  };
  const quadratic = (b: Point, end: Point) => {
    cubic(mixPoints(at, b, 2 / 3), mixPoints(end, b, 2 / 3), end);
    control = b;
  };
  const straight = (end: Point) => {
    at = end;
    points.push(at);
  };
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i]!)) command = tokens[i++]!;
    const relative = command === command.toLowerCase();
    switch (command.toUpperCase()) {
      case "M":
        straight(point());
        start = at;
        command = relative ? "l" : "L";
        break;
      case "L":
        straight(point());
        break;
      case "H":
        straight([number() + (relative ? at[0] : 0), at[1]]);
        break;
      case "V":
        straight([at[0], number() + (relative ? at[1] : 0)]);
        break;
      case "C":
        cubic(point(), point(), point());
        break;
      case "S":
        cubic(mirrored(), point(), point());
        break;
      case "Q":
        quadratic(point(), point());
        break;
      case "T":
        quadratic(mirrored(), point());
        break;
      case "A":
        i += 5;
        straight(point());
        break;
      case "Z":
        at = start;
        break;
      default:
        throw new Error(`Unknown path command ${command}`);
    }
  }
  return points;
};

const ellipsePoints = (cx: number, cy: number, rx: number, ry: number) =>
  Array.from({ length: 48 }, (_, i): Point => {
    const angle = (i * Math.PI) / 24;
    return [cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)];
  });

const shapePoints = (shape: BouilleShape): ReadonlyArray<Point> => {
  switch (shape.tag) {
    case "path":
      return pathPoints(shape.props.d);
    case "circle":
      return ellipsePoints(shape.props.cx, shape.props.cy, shape.props.r, shape.props.r);
    case "ellipse":
      return ellipsePoints(shape.props.cx, shape.props.cy, shape.props.rx, shape.props.ry);
    case "rect": {
      const { x, y, width, height } = shape.props;
      return [
        [x, y],
        [x + width, y],
        [x, y + height],
        [x + width, y + height],
      ];
    }
  }
};

/** The `translate() rotate() scale()` an accessory is placed with. */
const placeOf = (transform = "") => {
  const values = (name: string) =>
    new RegExp(`${name}\\(([^)]*)\\)`).exec(transform)?.[1]!.split(" ").map(Number);
  const [x, y] = values("translate") ?? [0, 0];
  const angle = ((values("rotate")?.[0] ?? 0) * Math.PI) / 180;
  const scale = values("scale")?.[0] ?? 1;
  return {
    scale,
    at: ([px, py]: Point): Point => [
      x! + scale * (px * Math.cos(angle) - py * Math.sin(angle)),
      y! + scale * (px * Math.sin(angle) + py * Math.cos(angle)),
    ],
    inverse: ([px, py]: Point): Point => [
      ((px - x!) * Math.cos(angle) + (py - y!) * Math.sin(angle)) / scale,
      ((py - y!) * Math.cos(angle) - (px - x!) * Math.sin(angle)) / scale,
    ],
  };
};

/** What a shape covers, its stroke included. */
const boxOf = (shape: BouilleShape, transform?: string, strokeWidth = 0): Box => {
  const place = placeOf(transform);
  const points = shapePoints(shape).map(place.at);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const reach = ((shape.props.strokeWidth ?? strokeWidth) / 2) * place.scale;
  return {
    left: Math.min(...xs) - reach,
    top: Math.min(...ys) - reach,
    right: Math.max(...xs) + reach,
    bottom: Math.max(...ys) + reach,
  };
};

const overflow = ({ left, top, right, bottom }: Box) =>
  Math.max(0, -left, -top, right - 100, bottom - 100);

/** A busy bot looks down and to the left, and its body leans a little that way for as long. */
const restingDrift = (state: BouilleState): Point => (state === "working" ? [-0.4, 0.4] : [0, 0]);

const forEachPose = (visit: (shape: (typeof BOT_SHAPES)[number], state: BouilleState) => void) => {
  for (const shape of BOT_SHAPES) for (const state of BOUILLE_STATES) visit(shape, state);
};

it("gives every outline of a form the same number of points", () => {
  for (const shape of BOT_SHAPES) {
    const lengths = Object.values(FORM_POSES[shape]).flatMap(({ shadow, light }) =>
      [shadow, light].map((outline) => outline.split(" ").length),
    );
    expect(new Set(lengths), shape).toEqual(new Set([112]));
  }
});

describe("the 100-unit box", () => {
  it("holds the body of every form in every mood and color, with its edge", () => {
    const outside: Array<string> = [];
    forEachPose((form, state) => {
      const [x, y] = restingDrift(state);
      const { shadow, light } = restingBody(form, state);
      const boxes = [shadow, light].map((d) => boxOf({ tag: "path", props: { d } }));
      for (const color of BOT_COLORS) {
        const { edge } = drawFigure({ form, color, accessory: "none", state, size: 96 });
        const reach = edge === null ? 0 : 1.3;
        for (const { left, top, right, bottom } of boxes) {
          const over = overflow({
            left: left - reach + x,
            top: top - reach + y,
            right: right + reach + x,
            bottom: bottom + reach + y,
          });
          if (over > 0) outside.push(`${form} ${state} ${color}: ${over.toFixed(2)}`);
        }
      }
    });
    expect(outside).toEqual([]);
  });

  it("holds every accessory on every form in every mood and size", () => {
    const outside: Array<string> = [];
    let drawings = 0;
    forEachPose((form, state) => {
      for (const accessory of BOT_ACCESSORIES) {
        for (const size of SIZES) {
          const figure = drawFigure({ form, color: "#38a8f5", accessory, state, size });
          const worn = figure.accessory;
          const boxes = [
            ...(worn?.behind ?? []).map((shape) => boxOf(shape)),
            ...(worn?.objects ?? []).flatMap(({ transform, rim, shapes }) => [
              ...(rim?.shapes ?? []).map((shape) => boxOf(shape, transform, rim?.width)),
              ...shapes.map((shape) => boxOf(shape, transform)),
            ]),
            ...figure.cheeks.map((props) => boxOf({ tag: "ellipse", props })),
            ...(figure.tear ? [boxOf({ tag: "path", props: { d: figure.tear } })] : []),
          ];
          const over = Math.max(...boxes.map(overflow));
          if (over > 0) outside.push(`${form} ${accessory} ${state} ${size}: ${over.toFixed(2)}`);
          drawings++;
        }
      }
    });
    expect(outside).toEqual([]);
    expect(drawings).toBe(8 * 10 * 5 * SIZES.length);
  });
});

describe("the status badge", () => {
  /** Where an open eye is, from the transform that draws it. */
  const eyeOf = (transform: string) => {
    const [x, y, scaleX, scaleY] = transform.match(/-?[\d.]+/g)!.map(Number);
    return { x: x!, y: y!, rx: 6.2 * scaleX!, ry: 9 * scaleY! };
  };

  /** The share of an eye behind the badge or in the gap around it. */
  const hidden = (eye: ReturnType<typeof eyeOf>, size: number, [dx, dy]: Point) => {
    const { cx, cy, r } = figureBadge(size).cutout;
    let inside = 0;
    let total = 0;
    for (let i = -10; i <= 10; i++) {
      for (let j = -10; j <= 10; j++) {
        if (Math.hypot(i, j) > 10) continue;
        total++;
        const x = eye.x + dx + (eye.rx * i) / 10;
        const y = eye.y + dy + (eye.ry * j) / 10;
        if (Math.hypot(x - cx, y - cy) < r) inside++;
      }
    }
    return inside / total;
  };

  it("never hides the left eye, nor half of the right one at rest", () => {
    // The furthest the eyes go towards the badge as they follow the cursor.
    const towardsBadge: Point = [3.2, 2.6];
    const wrong: Array<string> = [];
    forEachPose((form, state) => {
      if (state === "idle") return;
      for (const accessory of BOT_ACCESSORIES) {
        for (const size of SIZES) {
          const { eyes } = drawFigure({ form, color: "#38a8f5", accessory, state, size });
          const [left, right] = eyes.map((eye) => eyeOf(eye.open));
          const name = `${form} ${accessory} ${state} ${size}`;
          if (hidden(left!, size, towardsBadge) > 0) wrong.push(`${name}: left`);
          if (hidden(right!, size, [0, 0]) > 0.5) wrong.push(`${name}: right`);
        }
      }
    });
    expect(wrong).toEqual([]);
  });

  it("keeps what the bot wears off the middle of the left eye", () => {
    const wrong: Array<string> = [];
    forEachPose((form, state) => {
      for (const accessory of BOT_ACCESSORIES) {
        // Their lens is in front of the eye, not over it.
        if (accessory === "magnifier" || accessory === "glasses") continue;
        for (const size of SIZES) {
          const figure = drawFigure({ form, color: "#38a8f5", accessory, state, size });
          const eye = eyeOf(figure.eyes[0]!.open);
          for (const { transform, shapes } of figure.accessory?.objects ?? []) {
            const at = placeOf(transform).inverse([eye.x, eye.y]);
            for (const shape of shapes) {
              if (shape.props.fill === "none") continue;
              const { left, top, right, bottom } = boxOf(shape);
              if (left < at[0] && right > at[0] && top < at[1] && bottom > at[1]) {
                wrong.push(`${form} ${accessory} ${state} ${size}`);
              }
            }
          }
        }
      }
    });
    expect(wrong).toEqual([]);
  });
});

it("carries the eyes and the hat from one mood to the next without a jump", () => {
  for (const form of BOT_SHAPES) {
    BOUILLE_STATES.forEach((from, i) => {
      for (const to of BOUILLE_STATES) {
        const stillFrom = BOUILLE_STATES.map((_, k) => (k === i ? 1 : 0));
        const { eyes, head } = blendedAnchors(form, stillFrom, to);
        const [before, after] = [FORM_POSES[form][from], FORM_POSES[form][to]];
        expect(after.eyes.x + eyes.x).toBeCloseTo(before.eyes.x);
        expect(after.eyes.y + eyes.y).toBeCloseTo(before.eyes.y);
        expect(after.head.x + head.x).toBeCloseTo(before.head.x);
        expect(after.head.y + head.y).toBeCloseTo(before.head.y);
        expect(after.head.tilt + head.tilt).toBeCloseTo(before.head.tilt);
      }
    });
  }
});
