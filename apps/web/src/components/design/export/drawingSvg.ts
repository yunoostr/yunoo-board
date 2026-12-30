/**
 * The drawing as an SVG file, element by element. Every tag and attribute is one this file names, and
 * what someone wrote only ever becomes the value of an attribute or a text: nothing in a design can
 * add a script, a link or an address to the file.
 */
import type { DesignProps } from "@yunoo/contracts";

import type { DesignBox } from "../designGeometry";
import { outlineDashes, outlinePath } from "../designOutline";
import {
  boxStroke,
  cornerRadii,
  type DesignPaint,
  type DesignStroke,
  solidFills,
  strokeOutset,
  strokesOf,
} from "../designPaint";
import type { DesignNode } from "../designTree";
import type { DesignRect, DesignSize } from "../designView";
import { type PreparedDrawing, xmlText } from "./exportDrawing";
import type { TextPiece } from "./textLayout";

const SVG = "http://www.w3.org/2000/svg";
type Value = string | number | undefined;

const tidy = (value: number) => Math.round(value * 1000) / 1000 + 0;

/** The attributes that say a color. SVG has the opacity apart, and other apps read no `#rrggbbaa`. */
function paintAs(
  name: "fill" | "stroke",
  { color, opacity }: Pick<DesignPaint, "color" | "opacity">,
) {
  const said = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (said === null) return { [name]: "none" };
  const alpha = tidy(opacity * (said[2] === undefined ? 1 : Number.parseInt(said[2], 16) / 255));
  return { [name]: `#${said[1]}`, [`${name}-opacity`]: alpha === 1 ? undefined : alpha };
}

/** CSS shrinks the corners of a box together when two of them do not fit on a side. */
function fittedRadii({ width, height }: DesignSize, radii: ReadonlyArray<number>) {
  const [topLeft = 0, topRight = 0, bottomRight = 0, bottomLeft = 0] = radii;
  const share = Math.min(
    1,
    ...[
      [width, topLeft + topRight],
      [height, topRight + bottomRight],
      [width, bottomRight + bottomLeft],
      [height, bottomLeft + topLeft],
    ].map(([side, taken]) => (taken! > 0 ? side! / taken! : 1)),
  );
  return [topLeft, topRight, bottomRight, bottomLeft].map((radius) => radius * share);
}

/** A box with rounded corners, clockwise from the end of its top left one. */
function boxPath({ x, y, width, height }: DesignRect, radii: ReadonlyArray<number>): string {
  const [a = 0, b = 0, c = 0, d = 0] = radii;
  const [right, bottom] = [x + width, y + height];
  const arc = (radius: number, toX: number, toY: number) =>
    radius === 0 ? "" : `A${tidy(radius)},${tidy(radius)},0,0,1,${tidy(toX)},${tidy(toY)}`;
  return [
    `M${tidy(x + a)},${tidy(y)}`,
    `H${tidy(right - b)}`,
    arc(b, right, y + b),
    `V${tidy(bottom - c)}`,
    arc(c, right - c, bottom),
    `H${tidy(x + d)}`,
    arc(d, x, bottom - d),
    `V${tidy(y + a)}`,
    arc(a, x + a, y),
    "Z",
  ].join("");
}

/** The room between dashes that lets a whole number of them fit, as browsers choose it. */
function dashGap(length: number, dash: number, gap: number, closed: boolean): number {
  const fewest = Math.max(1, Math.floor((closed ? length : length + gap) / (dash + gap)));
  const gapFor = (dashes: number) => {
    const gaps = closed ? dashes : dashes - 1;
    return gaps <= 0 ? 0 : (length - dashes * dash) / gaps;
  };
  const [wide, narrow] = [gapFor(fewest), gapFor(fewest + 1)];
  return narrow <= 0 || Math.abs(wide - gap) < Math.abs(narrow - gap) ? wide : narrow;
}

/** How a CSS outline cuts its line: dots are round, and dashes are longer on a thin line. */
function cssDashes({ style, width }: DesignStroke, length: number, closed: boolean) {
  if (style === "solid") return {};
  if (style === "dotted") {
    const gap = dashGap(length, width, width, closed);
    return { "stroke-dasharray": `0 ${tidy(gap + width)}`, "stroke-linecap": "round" };
  }
  const [dash, gap] = width >= 3 ? [2 * width, width] : [3 * width, 2 * width];
  return { "stroke-dasharray": `${tidy(dash)} ${tidy(dashGap(length, dash, gap, closed))}` };
}

const isEllipse = ({ element }: DesignNode) => element.type === "ellipse";

export function drawingSvg({ node, area, size, texts, fontRules }: PreparedDrawing): string {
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

  /** What a box is filled with, and its outline, which CSS puts past the edge without moving it. */
  const boxShapes = (shape: DesignNode): Array<Node> => {
    const { element, box } = shape;
    const { props } = element;
    const around = (by: number): Node | string => {
      const rect = {
        x: -by,
        y: -by,
        width: box.width + 2 * by,
        height: box.height + 2 * by,
      };
      if (rect.width <= 0 || rect.height <= 0) return "";
      const radii = fittedRadii(box, cornerRadii(props.corners) ?? []);
      return boxPath(
        rect,
        // A sharp corner stays sharp, however far from the edge.
        radii.map((radius) => (radius === 0 ? 0 : Math.max(0, radius + by))),
      );
    };
    const drawnAs = (by: number, attributes: Record<string, Value>) => {
      if (!isEllipse(shape)) return make("path", { d: String(around(by)), ...attributes });
      const [rx, ry] = [box.width / 2, box.height / 2];
      return make("ellipse", {
        cx: rx,
        cy: ry,
        rx: Math.max(0, rx + by),
        ry: Math.max(0, ry + by),
        ...attributes,
      });
    };
    const fills = solidFills(props.fills).map((fill) => drawnAs(0, paintAs("fill", fill)));
    const stroke = boxStroke(props.strokes);
    if (stroke === undefined) return fills;
    const by = strokeOutset(stroke) - stroke.width / 2;
    const look = { fill: "none", ...paintAs("stroke", stroke), "stroke-width": stroke.width };
    const radii = cornerRadii(props.corners) ?? [];
    const isSharp = !isEllipse(shape) && radii.every((radius) => radius === 0);
    if (stroke.style === "solid" || !isSharp) {
      const [width, height] = [box.width + 2 * by, box.height + 2 * by];
      const length = isEllipse(shape)
        ? ellipseLength(width / 2, height / 2)
        : 2 * (width + height) -
          fittedRadii(box, radii).reduce(
            (sum, radius) => sum + (radius === 0 ? 0 : (2 - Math.PI / 2) * (radius + by)),
            0,
          );
      return [...fills, drawnAs(by, { ...look, ...cssDashes(stroke, length, true) })];
    }
    return [
      ...fills,
      ...sideLines(box, by, stroke).map(({ d, length }) =>
        make("path", { d, ...look, ...cssDashes(stroke, length, false) }),
      ),
    ];
  };

  const outline = (shape: DesignNode): Array<Node> => {
    const { type, props } = shape.element;
    const rule = props.fillRule === "evenodd" ? "evenodd" : undefined;
    return [
      ...(type === "line" ? [] : solidFills(props.fills)).map((fill) =>
        make("path", { d: outlinePath(shape), ...paintAs("fill", fill), "fill-rule": rule }),
      ),
      ...strokesOf(props.strokes).map((stroke) =>
        make("path", {
          d: outlinePath(shape, stroke.width),
          fill: "none",
          ...paintAs("stroke", stroke),
          "stroke-width": stroke.width,
          "stroke-dasharray": outlineDashes(stroke),
        }),
      ),
    ];
  };

  const letters = (piece: TextPiece, props: DesignProps, isRightToLeft: boolean) => {
    const { run, font } = piece;
    const { color } = run.settings;
    const fill = solidFills(props.fills).at(-1) ?? { color: "#000000", opacity: 1 };
    const lines = [props.decoration, run.settings.decoration].filter(
      (each, index, all) =>
        (each === "underline" || each === "line-through") && all.indexOf(each) === index,
    );
    const made = make("text", {
      x: piece.x,
      y: piece.baseline,
      ...paintAs("fill", typeof color === "string" ? { color, opacity: 1 } : fill),
      // Its name before it was one file for every weight, which other apps know it by.
      "font-family": font.family.replace('"Inter Variable"', '"Inter Variable", Inter'),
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

  const drawn = (shape: DesignNode): ReadonlyArray<Node> => {
    const { element, box, children, clips } = shape;
    const { id, type, props } = element;
    if (props.hidden === true) return [];
    const own: Array<Node> = [];
    const held = children.flatMap(drawn);
    if (type === "text") {
      const layout = texts.get(id);
      own.push(
        ...(layout?.pieces ?? []).map((piece) => letters(piece, props, layout!.isRightToLeft)),
      );
    } else if (type === "line" || type === "polygon" || type === "star" || type === "path") {
      own.push(...outline(shape));
    } else if (type === "frame" || type === "rectangle" || type === "ellipse") {
      own.push(...boxShapes(shape));
    }
    if (clips) {
      const radii = fittedRadii(box, cornerRadii(props.corners) ?? []);
      own.push(
        make("clipPath", { id: `clip-${id}` }, [
          make("path", { d: boxPath({ x: 0, y: 0, width: box.width, height: box.height }, radii) }),
        ]),
        make("g", { "clip-path": `url(#clip-${id})` }, held),
      );
    } else own.push(...held);
    if (own.length === 0) return [];
    const { name, opacity } = props;
    return [
      make(
        "g",
        {
          "data-name": typeof name === "string" && name !== "" ? name : undefined,
          transform: placeAttribute(box, type === "line"),
          opacity: typeof opacity === "number" && opacity !== 1 ? opacity : undefined,
        },
        own,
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
  if (texts.size > 0) {
    // Every space counts, and letters are as wide at every size.
    const rule = "text{white-space:pre;text-rendering:geometricPrecision}";
    root.append(written("style", `${rule}\n${fontRules}`));
  }
  root.append(...drawn(node));
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(file)}\n`;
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

/** Ramanujan's, to a thousandth. */
const ellipseLength = (a: number, b: number) =>
  Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));

/** A sharp box is outlined side by side, each with a whole number of dashes. */
function sideLines({ width, height }: DesignBox, by: number, stroke: DesignStroke) {
  const [left, top, right, bottom] = [-by, -by, width + by, height + by];
  const thickness = stroke.width;
  // The first and the last dot are round, and stand on the corners.
  const half = stroke.style === "dotted" ? 0 : thickness / 2;
  return [
    {
      d: `M${tidy(left - half)},${tidy(top)}H${tidy(right + half)}`,
      length: right - left + thickness,
    },
    {
      d: `M${tidy(right)},${tidy(top - half)}V${tidy(bottom + half)}`,
      length: bottom - top + thickness,
    },
    {
      d: `M${tidy(left - half)},${tidy(bottom)}H${tidy(right + half)}`,
      length: right - left + thickness,
    },
    {
      d: `M${tidy(left)},${tidy(top - half)}V${tidy(bottom + half)}`,
      length: bottom - top + thickness,
    },
  ];
}
