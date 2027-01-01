/**
 * The drawing as an SVG file, element by element. Every tag and attribute is one this file names, and
 * what someone wrote only ever becomes the value of an attribute or a text: nothing in a design can
 * add a script, a link or an address to the file. An image is in it whole, as data. Nor does the file hold what the drawing does not
 * show: a part cut away by a frame, a transparent one, the name of a layer.
 */
import type { DesignProps } from "@yunoo/contracts";
import { boxEdge } from "@yunoo/shared/designShapes";

import { type DesignBox, PAGE_SPACE } from "../designGeometry";
import { outlinePath } from "../designOutline";
import {
  blendOf,
  castShadows,
  dashOf,
  type DesignFlatPaint,
  type DesignGradientPaint,
  type DesignColorPaint,
  type DesignPaint,
  type DesignShadow,
  type DesignStroke,
  effectsOf,
  effectStyle,
  isClear,
  isDesignBox,
  outsideOf,
  shapePaints,
  strokesOf,
  svgStops,
  tintOf,
} from "../designPaint";
import { noteOf } from "../designText";
import type { DesignNode } from "../designTree";
import { boundsOf, type DesignRect, grown } from "../designView";
import { inkOf } from "./drawingInk";
import type { PreparedDrawing } from "./exportDrawing";
import { xmlText } from "./measureDrawing";
import { withKnownNames } from "./exportFonts";
import { svgImages } from "../images/imageSvg";
import type { TextPiece } from "./textLayout";

const SVG = "http://www.w3.org/2000/svg";
type Value = string | number | undefined;

const tidy = (value: number) => Math.round(value * 1000) / 1000 + 0;

/** The attributes that say a color. SVG has the opacity apart, and other apps read no `#rrggbbaa`. */
function paintAs(
  name: "fill" | "stroke" | "stop",
  { color, opacity }: Pick<DesignFlatPaint, "color" | "opacity">,
) {
  const colorName = name === "stop" ? "stop-color" : name;
  const said = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (said === null) return { [colorName]: "none" };
  const alpha = tidy(opacity * (said[2] === undefined ? 1 : Number.parseInt(said[2], 16) / 255));
  return { [colorName]: `#${said[1]}`, [`${name}-opacity`]: alpha === 1 ? undefined : alpha };
}

const shadowsOf = (
  { effects }: DesignProps,
  wanted: DesignShadow["kind"],
): ReadonlyArray<DesignShadow> =>
  effectsOf(effects).flatMap((effect) =>
    effect.kind === wanted && !isClear(effect.color, 1) ? [effect] : [],
  );
const blurOf = ({ effects }: DesignProps) =>
  effectsOf(effects).reduce(
    (sum, effect) => (effect.kind === "blur" ? sum + effect.radius : sum),
    0,
  );

/** Whether CSS keeps the blends inside an element from what is behind it, where SVG would not. */
function isApart({ element: { type, props }, box: { x, y, rotation } }: DesignNode): boolean {
  const { filter, backdropFilter } = effectStyle(type, props.effects, "");
  return (
    rotation !== 0 ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    filter !== undefined ||
    backdropFilter !== undefined
  );
}
/** Whether something it holds mixes with what the element itself paints. */
const holdsBlend = ({ children }: DesignNode): boolean =>
  children.some((child) => {
    const { props } = child.element;
    if (props.hidden === true) return false;
    if (blendOf(props) !== "normal") return true;
    const isFaded = typeof props.opacity === "number" && props.opacity < 1;
    return !isFaded && !isApart(child) && holdsBlend(child);
  });

const rectPath = ({ x, y, width, height }: DesignRect) =>
  `M${tidy(x)},${tidy(y)}h${tidy(width)}v${tidy(height)}h${tidy(-width)}Z`;

export const drawingSvg = (drawing: PreparedDrawing): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(drawingDocument(drawing))}\n`;

/** The same before it is written: a PDF is made of it too (`pdf/drawingPdf.ts`). */
export function drawingDocument(drawing: PreparedDrawing): XMLDocument {
  const { node, area, size, texts, shown, fontRules, images } = drawing;
  const file = document.implementation.createDocument(SVG, "svg");
  const make = (tag: string, attributes: Record<string, Value>, held: ReadonlyArray<Node> = []) => {
    const made = file.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) {
      if (value !== undefined) {
        made.setAttribute(name, typeof value === "number" ? String(tidy(value)) : xmlText(value));
      }
    }
    made.append(...held);
    return made;
  };
  const written = (tag: string, text: string) =>
    make(tag, {}, [file.createTextNode(xmlText(text))]);

  const counts = new Map<string, number>();
  /** Never the id of an element, which may say what the part is. */
  const newId = (kind: string) => {
    const count = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, count);
    return `${kind}-${count}`;
  };
  const pictures = svgImages(make, newId, images);
  /** The name of each class is its rule's. */
  const classes = new Map<string, string>();

  const gradientAs = (id: string, { gradient, line, opacity }: DesignGradientPaint) => {
    const { from, to, length } = line;
    const stops = svgStops(gradient).map(({ at, color }) =>
      make("stop", { offset: at, ...paintAs("stop", { color, opacity }) }),
    );
    const units = { id, gradientUnits: "userSpaceOnUse" };
    return gradient.kind === "linear"
      ? make("linearGradient", { ...units, x1: from.x, y1: from.y, x2: to.x, y2: to.y }, stops)
      : make("radialGradient", { ...units, cx: from.x, cy: from.y, r: length }, stops);
  };
  /** Each paint as the attributes that use it, with the gradients they name. */
  const paintsAs = (paints: ReadonlyArray<DesignColorPaint>) => {
    const gradients: Array<Node> = [];
    const looks = paints.map((paint): Record<string, Value> => {
      if ("color" in paint) return paintAs("fill", paint);
      const id = newId("gradient");
      gradients.push(gradientAs(id, paint));
      return { fill: `url(#${id})` };
    });
    return { gradients, looks };
  };
  /** Every fill of one shape, from back to front. */
  const fillsAs = (
    paints: ReadonlyArray<DesignPaint>,
    box: DesignBox,
    path: { readonly d: string; readonly "fill-rule"?: string | undefined },
  ): ReadonlyArray<Node> =>
    paints.flatMap((paint) => {
      if ("image" in paint) return pictures.fill(paint, box, path);
      const { gradients, looks } = paintsAs([paint]);
      return [...gradients, ...looks.map((look) => make("path", { ...path, ...look }))];
    });
  const strokeAs = (stroke: DesignStroke, d: string) => {
    const { strokeDasharray, strokeLinecap, strokeLinejoin } = dashOf(stroke);
    return make("path", {
      d,
      fill: "none",
      ...paintAs("stroke", stroke),
      "stroke-width": stroke.width,
      "stroke-dasharray": strokeDasharray,
      "stroke-linecap": strokeLinecap,
      "stroke-linejoin": strokeLinejoin,
    });
  };
  const clipped = (path: Record<string, Value>, held: ReadonlyArray<Node>): ReadonlyArray<Node> => {
    const id = newId("clip");
    return [
      make("clipPath", { id }, [make("path", path)]),
      make("g", { "clip-path": `url(#${id})` }, held),
    ];
  };
  const filterIn = (region: DesignRect, held: ReadonlyArray<Node>) => {
    const id = newId("filter");
    const made = make(
      "filter",
      { id, filterUnits: "userSpaceOnUse", ...region, "color-interpolation-filters": "sRGB" },
      held,
    );
    return { made, use: `url(#${id})` };
  };

  /** The shadow of a box, as CSS casts it: only outside the box, or only inside. */
  const boxShadow = ({ element, box }: DesignNode, shadow: DesignShadow): ReadonlyArray<Node> => {
    const { type, props } = element;
    const { kind, x, y, blur, spread, color } = shadow;
    const isInner = kind === "inner-shadow";
    const edge = boxEdge(type, box, props.corners);
    const cast = boxEdge(type, box, props.corners, isInner ? -spread : spread);
    const own = { x: 0, y: 0, width: box.width, height: box.height };
    const reach = 1.5 * blur + Math.abs(spread) + Math.max(Math.abs(x), Math.abs(y)) + 1;
    const all = grown(own, reach, reach);
    // Past what the clip shows, so the blur of its own edge stays out of sight.
    const around = rectPath(grown(all, reach, reach));
    const softened =
      blur > 0 ? filterIn(all, [make("feGaussianBlur", { stdDeviation: blur / 2 })]) : null;
    const shade = make("path", {
      d: isInner ? `${around}${cast}` : cast,
      "fill-rule": isInner ? "evenodd" : undefined,
      ...paintAs("fill", { color, opacity: 1 }),
      transform: x === 0 && y === 0 ? undefined : `translate(${tidy(x)} ${tidy(y)})`,
    });
    return [
      ...(softened === null ? [] : [softened.made]),
      ...clipped(isInner ? { d: edge } : { d: `${rectPath(all)}${edge}`, "clip-rule": "evenodd" }, [
        softened === null ? shade : make("g", { filter: softened.use }, [shade]),
      ]),
    ];
  };

  /** Everything but its strokes, apart from what is outside its edge. */
  const boxShapes = (shape: DesignNode) => {
    const { element, box } = shape;
    const { type, props } = element;
    const edge = boxEdge(type, box, props.corners);
    return {
      outside: shadowsOf(props, "shadow").flatMap((shadow) => boxShadow(shape, shadow)),
      inside: [
        ...fillsAs(shapePaints(props.fills, box), box, { d: edge }),
        ...shadowsOf(props, "inner-shadow").flatMap((shadow) => boxShadow(shape, shadow)),
      ],
    };
  };
  /** CSS puts an outline past the edge without moving it. */
  const boxStrokes = ({ element: { type, props }, box }: DesignNode) =>
    strokesOf(props.strokes).map((stroke) =>
      strokeAs(stroke, boxEdge(type, box, props.corners, outsideOf(stroke))),
    );
  /** A box, then what it holds, cut at its edge when it is a frame that cuts. */
  const boxParts = (shape: DesignNode, held: ReadonlyArray<Node>): ReadonlyArray<Node> => {
    const { element, box, clips } = shape;
    const isShown = shown.ids.has(element.id);
    const { outside, inside } = isShown ? boxShapes(shape) : { outside: [], inside: [] };
    const strokes = () => (isShown ? boxStrokes(shape) : []);
    if (!clips || held.length === 0) return [...outside, ...inside, ...strokes(), ...held];
    const edge = boxEdge(element.type, box, element.props.corners);
    if (!holdsBlend(shape)) {
      return [...outside, ...inside, ...strokes(), ...clipped({ d: edge }, held)];
    }
    // SVG mixes nothing across a clip, so what is mixed with goes inside it too.
    const reach = Math.max(0, ...strokesOf(element.props.strokes).map(({ width }) => width)) + 1;
    const all = grown({ x: 0, y: 0, width: box.width, height: box.height }, reach, reach);
    const past = strokes();
    return [
      ...outside,
      ...(past.length === 0
        ? []
        : clipped({ d: `${rectPath(all)}${edge}`, "clip-rule": "evenodd" }, past)),
      ...clipped({ d: edge }, [...inside, ...strokes(), ...held]),
    ];
  };

  const outline = (shape: DesignNode): ReadonlyArray<Node> => {
    const { type, props } = shape.element;
    const rule = props.fillRule === "evenodd" ? "evenodd" : undefined;
    const fills = type === "line" ? [] : shapePaints(props.fills, shape.box);
    return [
      ...fillsAs(fills, shape.box, { d: outlinePath(shape), "fill-rule": rule }),
      ...strokesOf(props.strokes).map((stroke) =>
        strokeAs(stroke, outlinePath(shape, stroke.width)),
      ),
    ];
  };

  /** The shadows of all that is drawn, then a blur of it with its shadows, as `DesignShape` has them. */
  const filterOf = (shape: DesignNode) => {
    const { element, box } = shape;
    const { type, props } = element;
    const cast = isDesignBox(type) ? [] : castShadows(props.effects);
    const blur = blurOf(props);
    if (cast.length === 0 && blur === 0) return null;
    const nameOf = (index: number) => `shadow-${index + 1}`;
    const steps = cast.flatMap(({ x, y, blur: soft, color }, index) => [
      make("feColorMatrix", { in: "SourceAlpha", values: tintOf(color) }),
      ...(soft === 0 ? [] : [make("feGaussianBlur", { stdDeviation: soft / 2 })]),
      make("feOffset", { dx: x, dy: y, result: nameOf(index) }),
    ]);
    if (cast.length > 0) {
      const under = cast.map((_, index) => make("feMergeNode", { in: nameOf(index) })).toReversed();
      steps.push(make("feMerge", {}, [...under, make("feMergeNode", { in: "SourceGraphic" })]));
    }
    // What came before it, or the drawing itself.
    if (blur > 0) steps.push(make("feGaussianBlur", { stdDeviation: blur }));
    const alone = { ...shape, box: { ...box, x: 0, y: 0, rotation: 0 } };
    // A group with nothing left to see has no room, and nothing to filter.
    const room = boundsOf(inkOf(alone, PAGE_SPACE, drawing));
    return room === null ? null : filterIn(grown(room, 1, 1), steps);
  };

  const letters = (
    piece: TextPiece,
    look: Record<string, Value>,
    props: DesignProps,
    isRightToLeft: boolean,
  ) => {
    const { run, font, isMarker } = piece;
    const lines = (isMarker ? [] : [props.decoration, run.settings.decoration]).filter(
      (each, index, all) =>
        (each === "underline" || each === "line-through") && all.indexOf(each) === index,
    );
    const made = make("text", {
      x: piece.x,
      y: piece.baseline,
      ...look,
      "font-family": withKnownNames(font.family),
      "font-size": Number.parseFloat(font.size),
      "font-weight": font.weight === "400" ? undefined : font.weight,
      "font-style": font.italic ? "italic" : undefined,
      "letter-spacing":
        font.letterSpacing === "normal" ? undefined : Number.parseFloat(font.letterSpacing),
      "text-decoration": lines.length === 0 ? undefined : lines.join(" "),
      direction: isRightToLeft ? "rtl" : undefined,
    });
    made.append(file.createTextNode(piece.text));
    return made;
  };

  const textShapes = ({ element, box }: DesignNode): ReadonlyArray<Node> => {
    const { id, props } = element;
    const note = noteOf(element);
    const { pieces, isRightToLeft } = texts.get(id) ?? { pieces: [], isRightToLeft: false };
    // One gradient for all the pieces that share it.
    const used = [...new Set(pieces.flatMap(({ paints }) => paints))];
    const { gradients, looks } = paintsAs(used);
    const radius = note?.radius ?? 0;
    const corners = {
      topLeft: radius,
      topRight: radius,
      bottomRight: radius,
      bottomLeft: radius,
    };
    return [
      ...(note === null
        ? []
        : fillsAs([{ id: "note", color: note.color, opacity: 1 }], box, {
            d: boxEdge("rectangle", box, corners),
          })),
      ...gradients,
      ...pieces.flatMap((piece) =>
        piece.paints.map((paint) =>
          letters(piece, looks[used.indexOf(paint)]!, props, isRightToLeft),
        ),
      ),
    ];
  };

  /** The part itself only when it shows: what a frame cuts away is not in the file either. */
  const drawn = (shape: DesignNode): ReadonlyArray<Node> => {
    const { element, box, children, mask } = shape;
    const { type, props } = element;
    const inside = children.flatMap(drawn);
    // Here, as a mask itself leaves nothing to see and is not among what shows.
    const held =
      mask === undefined || inside.length === 0
        ? inside
        : clipped({ d: mask.d, "clip-rule": mask.isEvenOdd ? "evenodd" : undefined }, inside);
    const isOutlined = type === "line" || type === "polygon" || type === "star" || type === "path";
    const parts = isDesignBox(type)
      ? boxParts(shape, held)
      : !shown.ids.has(element.id)
        ? held
        : type === "text"
          ? textShapes(shape)
          : type === "image"
            ? [...pictures.content(props, box), ...boxStrokes(shape)]
            : isOutlined
              ? outline(shape)
              : held;
    if (parts.length === 0) return [];
    const { opacity } = props;
    const blend = blendOf(props);
    const filter = filterOf(shape);
    const named = [
      ...(blend === "normal" ? [] : [["blend", `mix-blend-mode:${blend}`, blend] as const]),
      ...(isApart(shape) && holdsBlend(shape) ? [["apart", "isolation:isolate", ""] as const] : []),
    ].map(([kind, rule, more]) => {
      const name = more === "" ? kind : `${kind}-${more}`;
      classes.set(name, rule);
      return name;
    });
    return [
      ...(filter === null ? [] : [filter.made]),
      make(
        "g",
        {
          class: named.length === 0 ? undefined : named.join(" "),
          transform: placeAttribute(box, type === "line"),
          filter: filter?.use,
          opacity: typeof opacity === "number" && opacity !== 1 ? opacity : undefined,
        },
        parts,
      ),
    ];
  };

  const { width, height } = size;
  const root = file.documentElement;
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  root.setAttribute("viewBox", `${area.x} ${area.y} ${width} ${height}`);
  const { name } = node.element.props;
  if (typeof name === "string" && name !== "") root.append(written("title", name));
  const parts = drawn(node);
  const rules = [...classes].map(([name, rule]) => `.${name}{${rule}}`);
  if ([...texts.keys()].some((id) => shown.ids.has(id))) {
    // Every space counts, and letters are as wide at every size.
    rules.push("text{white-space:pre;text-rendering:geometricPrecision}", fontRules);
  }
  if (rules.length > 0) root.append(written("style", rules.join("\n")));
  root.append(...pictures.definitions(), ...parts);
  return file;
}

/** A line turns around its own middle, whatever height it is given. */
function placeAttribute({ x, y, width, height, rotation }: DesignBox, isLine: boolean) {
  const moved = x === 0 && y === 0 ? [] : [`translate(${tidy(x)} ${tidy(y)})`];
  const turned =
    rotation === 0
      ? []
      : [`rotate(${tidy(rotation)} ${tidy(width / 2)} ${tidy(isLine ? 0 : height / 2)})`];
  return [...moved, ...turned].join(" ") || undefined;
}
