import type { DesignProps } from "@yunoo/contracts";
import { type CSSProperties, Fragment, memo, useId } from "react";

import { cn } from "~/lib/utils";

import type { DesignBox } from "./designGeometry";
import {
  blendOf,
  borderRadius,
  boxBackground,
  boxPath,
  dashOf,
  type DesignGradient,
  type DesignPaint,
  type DesignStroke,
  effectStyle,
  ellipsePath,
  letterPaint,
  outsideOf,
  shapePaints,
  strokesOf,
} from "./designPaint";
import { runsOf, runStyle, textStyle } from "./designText";
import { cornersOf, type DesignNode } from "./designTree";
import type { DesignPoint, DesignSize } from "./designView";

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

/** One plain stroke around a box, which CSS draws by itself. Any other takes `BoxStrokes`. */
const outlineOf = (strokes: ReadonlyArray<DesignStroke>): CSSProperties | undefined => {
  const [stroke] = strokes;
  return strokes.length !== 1 || stroke?.style !== "solid"
    ? undefined
    : {
        outline: `${stroke.width}px solid ${stroke.paint}`,
        outlineOffset: outsideOf(stroke) - stroke.width / 2,
      };
};

/** What is done to an element as a whole, with all it holds. */
function layerStyle(props: DesignProps): CSSProperties {
  const { opacity } = props;
  const blend = blendOf(props);
  return {
    ...(typeof opacity === "number" && { opacity }),
    ...(blend !== "normal" && { mixBlendMode: blend }),
  };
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
  if (props.hidden === true || element.id === writingId) return null;
  const { boxShadow, filter, backdropFilter } = effectStyle(type, props.effects);
  const style: CSSProperties = {
    ...placeStyle(box),
    ...layerStyle(props),
    ...(filter !== undefined && { filter }),
  };
  const held = children.map((child) => (
    <DesignShape key={child.element.id} node={child} writingId={writingId} />
  ));
  switch (type) {
    case "frame":
    case "rectangle":
    case "ellipse": {
      const radius = type === "ellipse" ? "50%" : borderRadius(props.corners);
      const strokes = strokesOf(props.strokes);
      const outline = outlineOf(strokes);
      const looks: CSSProperties = {
        background: boxBackground(props.fills, box),
        borderRadius: radius,
        ...(boxShadow !== undefined && { boxShadow }),
        ...(clips && { overflow: "clip" }),
      };
      const place = {
        ...style,
        ...outline,
        ...(backdropFilter !== undefined && { backdropFilter }),
      };
      const className = type === "frame" && isOnPage ? "absolute shadow-md" : "absolute";
      if (strokes.length === 0 || outline !== undefined) {
        return (
          <div
            data-design-element={element.id}
            className={className}
            style={{ ...place, ...looks }}
          >
            {held}
          </div>
        );
      }
      const drawnStrokes = <BoxStrokes node={node} strokes={strokes} />;
      // A frame that hides what goes past its edges would cut its own stroke with it.
      return clips ? (
        <div
          data-design-element={element.id}
          className="absolute"
          style={{ ...place, borderRadius: radius }}
        >
          <div className={cn(className, "inset-0")} style={looks}>
            {held}
          </div>
          {drawnStrokes}
        </div>
      ) : (
        <div data-design-element={element.id} className={className} style={{ ...place, ...looks }}>
          {held}
          {drawnStrokes}
        </div>
      );
    }
    case "text":
      return (
        <div data-design-element={element.id} className="absolute" style={style}>
          <DesignText props={props} size={box} />
        </div>
      );
    case "line":
      return (
        <svg
          data-design-element={element.id}
          className="absolute overflow-visible"
          // A line's box has no height, and a browser draws nothing of an SVG without one.
          style={{ ...style, height: 1, transformOrigin: "50% 0" }}
        >
          <Strokes strokes={strokesOf(props.strokes)} path={linePath(box.width, props)} />
        </svg>
      );
    case "polygon":
    case "star":
    case "path": {
      const path = shapePath(node);
      if (backdropFilter === undefined) {
        return (
          <svg data-design-element={element.id} className="absolute overflow-visible" style={style}>
            <FilledShape node={node} path={path} />
          </svg>
        );
      }
      const clipPath = `path(${fillRuleOf(props)}, ${JSON.stringify(path === "" ? "M0,0Z" : path)})`;
      return (
        <div data-design-element={element.id} className="absolute" style={style}>
          <div className="absolute inset-0" style={{ backdropFilter, clipPath }} />
          <svg className="absolute size-full overflow-visible">
            <FilledShape node={node} path={path} />
          </svg>
        </div>
      );
    }
    default:
      // A group, or a type this version does not draw.
      return (
        <div data-design-element={element.id} className="absolute" style={style}>
          {held}
        </div>
      );
  }
});

function DesignText({ props, size }: { readonly props: DesignProps; readonly size: DesignSize }) {
  const { verticalAlign } = props;
  const { background } = letterPaint(props.fills, size);
  const style: CSSProperties = {
    ...textStyle(props),
    // Cut out of the whole box, so a gradient goes over all the lines and not over each.
    ...(background !== undefined && {
      backgroundImage: background,
      backgroundClip: "text",
      color: "transparent",
    }),
  };
  const runs = runsOf(props).map((run) => (
    <span key={run.id} style={runStyle(run)}>
      {run.text}
    </span>
  ));
  const isLower = verticalAlign === "middle" || verticalAlign === "bottom";
  if (!isLower && background === undefined) return <div style={style}>{runs}</div>;
  const alignContent = verticalAlign === "middle" ? "center" : isLower ? "end" : "start";
  return (
    <div className="grid h-full" style={{ ...style, alignContent }}>
      <div>{runs}</div>
    </div>
  );
}

const pathThrough = (points: ReadonlyArray<DesignPoint>) =>
  `M${points.map(({ x, y }) => `${x},${y}`).join("L")}Z`;
/** The edge of a shape that is no box. */
const shapePath = ({ element, box }: DesignNode): string => {
  if (element.type !== "path") return pathThrough(cornersOf(element, box));
  const { data } = element.props;
  return typeof data === "string" ? data : "";
};
/** An arrow head is this many times as long as its line is thick. */
const HEAD = 4;
const linePath =
  (width: number, { start, end }: DesignProps) =>
  (thickness: number) => {
    const head = thickness * HEAD;
    return [
      `M0,0L${width},0`,
      ...(start === "arrow" ? [`M${head},${-head}L0,0L${head},${head}`] : []),
      ...(end === "arrow" ? [`M${width - head},${-head}L${width},0L${width - head},${head}`] : []),
    ].join("");
  };

/** Each stroke is centered on its path. */
const Strokes = ({
  strokes,
  path,
}: {
  readonly strokes: ReadonlyArray<DesignStroke>;
  readonly path: string | ((width: number, stroke: DesignStroke) => string);
}) =>
  strokes.map((stroke) => (
    <path
      key={stroke.id}
      d={typeof path === "string" ? path : path(stroke.width, stroke)}
      style={{ stroke: stroke.paint }}
      fill="none"
      strokeWidth={stroke.width}
      {...dashOf(stroke)}
    />
  ));

/** The strokes of a box that CSS cannot draw as one outline: several, dashed or dotted. */
function BoxStrokes({
  node: { element, box },
  strokes,
}: {
  readonly node: DesignNode;
  readonly strokes: ReadonlyArray<DesignStroke>;
}) {
  const isEllipse = element.type === "ellipse";
  return (
    <svg className="pointer-events-none absolute top-0 left-0 size-full overflow-visible">
      <Strokes
        strokes={strokes}
        path={(_, stroke) =>
          isEllipse
            ? ellipsePath(box, outsideOf(stroke))
            : boxPath(box, element.props.corners, outsideOf(stroke))
        }
      />
    </svg>
  );
}

const fillRuleOf = ({ fillRule }: DesignProps) => (fillRule === "evenodd" ? "evenodd" : "nonzero");

/** What a CSS box cannot draw. A stroke is centered on the edge, wherever it is meant to be. */
function FilledShape({ node, path }: { readonly node: DesignNode; readonly path: string }) {
  const { element, box } = node;
  const { props } = element;
  const ids = useId();
  return (
    <>
      {shapePaints(props.fills, box).map((paint) => {
        const isFlat = "color" in paint;
        const id = `${ids}${paint.id}`;
        return (
          <Fragment key={paint.id}>
            {isFlat ? null : <ShapeGradient id={id} paint={paint} />}
            <path
              d={path}
              style={{ fill: isFlat ? paint.color : `url("#${id}")` }}
              fillRule={fillRuleOf(props)}
            />
          </Fragment>
        );
      })}
      <Strokes strokes={strokesOf(props.strokes)} path={path} />
    </>
  );
}

function ShapeGradient({
  id,
  paint: { gradient, line, stops },
}: {
  readonly id: string;
  readonly paint: Extract<DesignPaint, { readonly gradient: DesignGradient }>;
}) {
  const { from, to, length } = line;
  const colors = stops.map(({ id: stop, at, color }) => (
    <stop key={stop} offset={at} style={{ stopColor: color }} />
  ));
  // In units, as a box's: in shares, a gradient across would lean with the shape of the box.
  return gradient.kind === "linear" ? (
    <linearGradient
      id={id}
      gradientUnits="userSpaceOnUse"
      x1={from.x}
      y1={from.y}
      x2={to.x}
      y2={to.y}
    >
      {colors}
    </linearGradient>
  ) : (
    <radialGradient id={id} gradientUnits="userSpaceOnUse" cx={from.x} cy={from.y} r={length}>
      {colors}
    </radialGradient>
  );
}
