import type { DesignProps } from "@yunoo/contracts";
import { type CSSProperties, memo } from "react";

import type { DesignBox } from "./designGeometry";
import { outlineDashes, outlinePath } from "./designOutline";
import {
  boxBackground,
  boxStroke,
  cornerRadii,
  solidPaints,
  strokeOutset,
  strokesOf,
} from "./designPaint";
import { runsOf, runStyle, textStyle } from "./designText";
import type { DesignNode } from "./designTree";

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

function outlineStyle(strokes: Json | undefined): CSSProperties | undefined {
  const stroke = boxStroke(strokes);
  if (stroke === undefined) return undefined;
  const { width, paint, style } = stroke;
  return { outline: `${width}px ${style} ${paint}`, outlineOffset: strokeOutset(stroke) - width };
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
            borderRadius:
              type === "ellipse"
                ? "50%"
                : cornerRadii(props.corners)
                    ?.map((radius) => `${radius}px`)
                    .join(" "),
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

/** What a CSS box cannot draw. A stroke is centered on the edge, wherever it is meant to be. */
function Outline({ node }: { readonly node: DesignNode }) {
  const { element } = node;
  const { type, props } = element;
  const { fillRule } = props;
  const fills = type === "line" ? [] : solidPaints(props.fills);
  const filled = fills.length === 0 ? "" : outlinePath(node);
  return (
    <>
      {fills.map((paint, index) => (
        <path
          // oxlint-disable-next-line react/no-array-index-key -- a paint has no state, and its place is what tells it apart
          key={index}
          d={filled}
          style={{ fill: paint }}
          fillRule={fillRule === "evenodd" ? "evenodd" : "nonzero"}
        />
      ))}
      {strokesOf(props.strokes).map((stroke, index) => (
        <path
          // oxlint-disable-next-line react/no-array-index-key -- as above
          key={index}
          d={outlinePath(node, stroke.width)}
          style={{ stroke: stroke.paint }}
          fill="none"
          strokeWidth={stroke.width}
          strokeDasharray={outlineDashes(stroke)}
        />
      ))}
    </>
  );
}
