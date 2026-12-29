import type { DesignProps } from "@yunoo/contracts";
import { type CSSProperties, memo } from "react";

import type { DesignBox } from "./designGeometry";
import { boxBackground, solidPaints, strokesOf } from "./designPaint";
import { runsOf, runStyle, textStyle } from "./designText";
import { cornersOf, type DesignNode } from "./designTree";
import type { DesignPoint } from "./designView";

type Json = DesignProps[string];

/**
 * Where an element is drawn in the one that holds it. The browser puts boxes on whole pixels before
 * it enlarges them, so what is left of a unit goes into a transform. Only a turned element or one
 * between two units has one: each transform costs at every step of a gesture.
 */
function placeStyle({ x, y, width, height, rotation }: DesignBox): CSSProperties {
  const [left, top] = [Math.floor(x), Math.floor(y)];
  const isBetween = left !== x || top !== y;
  return {
    left,
    top,
    width,
    height,
    ...((isBetween || rotation !== 0) && {
      transform: `translate(${x - left}px, ${y - top}px) rotate(${rotation}deg)`,
    }),
  };
}

const CORNERS = ["topLeft", "topRight", "bottomRight", "bottomLeft"] as const;
const radiusOf = (corners: Json | undefined): string | undefined =>
  typeof corners !== "object" || corners === null || Array.isArray(corners)
    ? undefined
    : CORNERS.map((corner) => {
        const radius = corner in corners ? (corners as DesignProps)[corner] : undefined;
        return typeof radius === "number" ? `${radius}px` : "0";
      }).join(" ");

/** The front stroke of a box. A second one waits for the ticket that lets a hand add strokes. */
function outlineStyle(strokes: Json | undefined): CSSProperties | undefined {
  const stroke = strokesOf(strokes).at(-1);
  if (stroke === undefined) return undefined;
  const { width, paint, style, align } = stroke;
  const inwards = align === "outside" ? 0 : align === "inside" ? 1 : 0.5;
  return { outline: `${width}px ${style} ${paint}`, outlineOffset: -width * inwards };
}

/**
 * Drawn again only when its node changes: when the element does, or something it holds. The canvas
 * moves without it. No `contain`, and a clip only where something is cut: with a page's worth of
 * elements in view, the browser would sort them all into layers at each step of a gesture.
 */
export const DesignShape = memo(function DesignShape({
  node,
  isOnPage = false,
  writingId,
}: {
  readonly node: DesignNode;
  readonly isOnPage?: boolean;
  /** The text being typed, which its field shows instead. */
  readonly writingId: string | null;
}) {
  const { element, box, children, clips } = node;
  const { type, props } = element;
  const { hidden, opacity } = props;
  if (hidden === true || element.id === writingId) return null;
  const style: CSSProperties = {
    ...placeStyle(box),
    ...(typeof opacity === "number" && { opacity }),
  };
  const held = children.map((child) => (
    <DesignShape key={child.element.id} node={child} writingId={writingId} />
  ));
  switch (type) {
    case "frame":
    case "rectangle":
    case "ellipse":
      return (
        <div
          data-design-element={element.id}
          className={type === "frame" && isOnPage ? "absolute shadow-md" : "absolute"}
          style={{
            ...style,
            background: boxBackground(props.fills),
            borderRadius: type === "ellipse" ? "50%" : radiusOf(props.corners),
            ...outlineStyle(props.strokes),
            ...(clips && { overflow: "clip" }),
          }}
        >
          {held}
        </div>
      );
    case "text":
      return (
        <div data-design-element={element.id} className="absolute" style={style}>
          <DesignText props={props} />
        </div>
      );
    case "line":
    case "polygon":
    case "star":
    case "path":
      return (
        <svg
          data-design-element={element.id}
          className="absolute overflow-visible"
          // A line's box has no height, and a browser draws nothing of an SVG without one.
          style={type === "line" ? { ...style, height: 1, transformOrigin: "50% 0" } : style}
        >
          <Outline node={node} />
        </svg>
      );
    default:
      // A group, or a type this version does not draw.
      return (
        <div data-design-element={element.id} className="absolute" style={style}>
          {held}
        </div>
      );
  }
});

function DesignText({ props }: { readonly props: DesignProps }) {
  const { verticalAlign } = props;
  const runs = runsOf(props).map((run) => (
    <span key={run.id} style={runStyle(run)}>
      {run.text}
    </span>
  ));
  return verticalAlign === "middle" || verticalAlign === "bottom" ? (
    <div
      className="grid h-full"
      style={{ ...textStyle(props), alignContent: verticalAlign === "middle" ? "center" : "end" }}
    >
      <div>{runs}</div>
    </div>
  ) : (
    <div style={textStyle(props)}>{runs}</div>
  );
}

const pathThrough = (points: ReadonlyArray<DesignPoint>) =>
  `M${points.map(({ x, y }) => `${x},${y}`).join("L")}Z`;
/** An arrow head is this many times as long as its line is thick. */
const HEAD = 4;
const linePath = (width: number, thickness: number, { start, end }: DesignProps) => {
  const head = thickness * HEAD;
  return [
    `M0,0L${width},0`,
    ...(start === "arrow" ? [`M${head},${-head}L0,0L${head},${head}`] : []),
    ...(end === "arrow" ? [`M${width - head},${-head}L${width},0L${width - head},${head}`] : []),
  ].join("");
};

const DASHES = { solid: undefined, dashed: [3, 2], dotted: [1, 1] } as const;

/** What a CSS box cannot draw. A stroke is centered on the edge, wherever it is meant to be. */
function Outline({ node: { element, box } }: { readonly node: DesignNode }) {
  const { type, props } = element;
  const { data, fillRule } = props;
  const isLine = type === "line";
  const path = type === "path" ? (typeof data === "string" ? data : "") : null;
  const closed = path ?? (isLine ? "" : pathThrough(cornersOf(element, box)));
  const fills = isLine ? [] : solidPaints(props.fills);
  return (
    <>
      {fills.map((paint, index) => (
        <path
          // oxlint-disable-next-line react/no-array-index-key -- a paint has no state, and its place is what tells it apart
          key={index}
          d={closed}
          style={{ fill: paint }}
          fillRule={fillRule === "evenodd" ? "evenodd" : "nonzero"}
        />
      ))}
      {strokesOf(props.strokes).map(({ paint, width, style }, index) => (
        <path
          // oxlint-disable-next-line react/no-array-index-key -- as above
          key={index}
          d={isLine ? linePath(box.width, width, props) : closed}
          style={{ stroke: paint }}
          fill="none"
          strokeWidth={width}
          strokeDasharray={DASHES[style]?.map((share) => share * width).join(" ")}
        />
      ))}
    </>
  );
}
