import type { DesignProps } from "@yunoo/contracts";
import { boxEdge } from "@yunoo/shared/designShapes";
import { type CSSProperties, Fragment, memo, useId } from "react";

import type { DesignBox } from "./designGeometry";
import { outlinePath } from "./designOutline";
import {
  blendOf,
  borderRadius,
  boxBackground,
  castShadows,
  dashOf,
  type DesignGradientPaint,
  type DesignStroke,
  effectStyle,
  hasImageFill,
  isDesignBox,
  letterPaint,
  outsideOf,
  seen,
  shapePaints,
  strokesOf,
  svgStops,
  tintOf,
} from "./designPaint";
import { noteOf, runsOf, runStyle, textStyle } from "./designText";
import type { DesignNode } from "./designTree";
import type { DesignSize } from "./designView";
import { maskStyle, shownIn } from "./mask/maskNode";
import { BoxFills, ImageContent, ShapeImage } from "./images/DesignImagePaint";
import { DesignListLines } from "./text/DesignListLines";
import { listItems } from "./text/designLists";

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
        outline: `${stroke.width}px solid ${seen(stroke.color, stroke.opacity)}`,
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
  node: given,
  isOnPage = false,
  writingId,
}: {
  readonly node: DesignNode;
  readonly isOnPage?: boolean;
  /** The text being typed, which its field shows instead. */
  readonly writingId: string | null;
}) {
  const node = given.combined?.node ?? given;
  const { element, box, children, clips } = node;
  const { type, props } = element;
  const castId = useId();
  if (props.hidden === true || element.id === writingId) return null;
  const { boxShadow, filter, backdropFilter } = effectStyle(type, props.effects, castId);
  const shadows = isDesignBox(type) ? null : <CastShadows id={castId} effects={props.effects} />;
  const style: CSSProperties = {
    ...placeStyle(box),
    ...layerStyle(props),
    ...(filter !== undefined && { filter }),
  };
  const held = shownIn(children, node.mask).map((child) => (
    <DesignShape key={child.element.id} node={child} writingId={writingId} />
  ));
  switch (type) {
    case "frame":
    case "rectangle":
    case "ellipse": {
      const radius = type === "ellipse" ? "50%" : borderRadius(props.corners);
      const strokes = strokesOf(props.strokes);
      const hasImage = hasImageFill(props.fills);
      const fills = hasImage ? <BoxFills props={props} box={box} /> : null;
      // An outline would be under the layers of the fills.
      const outline = hasImage ? undefined : outlineOf(strokes);
      const looks: CSSProperties = {
        ...(!hasImage && { background: boxBackground(props.fills, box) }),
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
            {fills}
            {held}
          </div>
        );
      }
      // Under what the box holds, as an outline is. A frame that cuts would cut its own stroke too.
      const { overflow, ...uncut } = looks;
      return (
        <div data-design-element={element.id} className={className} style={{ ...place, ...uncut }}>
          {fills}
          <BoxStrokes node={node} strokes={strokes} />
          {overflow === undefined ? (
            held
          ) : (
            <div className="absolute inset-0" style={{ overflow, borderRadius: radius }}>
              {held}
            </div>
          )}
        </div>
      );
    }
    case "image":
      return (
        <div data-design-element={element.id} className="absolute" style={style}>
          {shadows}
          <ImageContent props={props} box={box} />
          <BoxStrokes node={node} strokes={strokesOf(props.strokes)} />
        </div>
      );
    case "text":
      return (
        <div
          data-design-element={element.id}
          className="absolute"
          style={{ ...style, ...noteStyle(element) }}
        >
          {shadows}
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
          {shadows}
          <Strokes
            strokes={strokesOf(props.strokes)}
            path={({ width }) => outlinePath(node, width)}
          />
        </svg>
      );
    case "polygon":
    case "star":
    case "path": {
      const path = outlinePath(node);
      const isFlat = box.width === 0 || box.height === 0;
      if (backdropFilter === undefined || isFlat) {
        return (
          <svg
            data-design-element={element.id}
            className="absolute overflow-visible"
            // A browser draws nothing of an SVG without a width or a height.
            style={
              isFlat
                ? {
                    ...style,
                    width: Math.max(1, box.width),
                    height: Math.max(1, box.height),
                    transformOrigin: `${box.width / 2}px ${box.height / 2}px`,
                  }
                : style
            }
          >
            {shadows}
            <FilledShape node={node} path={path} />
          </svg>
        );
      }
      const clipPath = `path(${fillRuleOf(props)}, ${JSON.stringify(path === "" ? "M0,0Z" : path)})`;
      return (
        <div data-design-element={element.id} className="absolute" style={style}>
          {shadows}
          <div className="absolute inset-0" style={{ backdropFilter, clipPath }} />
          <svg className="absolute size-full overflow-visible">
            <FilledShape node={node} path={path} />
          </svg>
        </div>
      );
    }
    case "mask":
      return (
        <div data-design-element={element.id} className="absolute" style={style}>
          {shadows}
          <div className="absolute inset-0" style={maskStyle(node.mask)}>
            {held}
          </div>
        </div>
      );
    default:
      // A group, or a type this version does not draw.
      return (
        <div data-design-element={element.id} className="absolute" style={style}>
          {shadows}
          {held}
        </div>
      );
  }
});

/** The sheet of a note, behind its letters. */
export const noteStyle = (
  element: Pick<DesignNode["element"], "type" | "props">,
): CSSProperties | undefined => {
  const note = noteOf(element);
  return note === null ? undefined : { background: note.color, borderRadius: note.radius };
};

/** Farther than any shadow goes. The browser itself works out only what is in view. */
const EVERYWHERE = { x: -1e5, y: -1e5, width: 2e5, height: 2e5 };
/** Several shadows of what is no box, each cast by what is drawn and not by the other shadows. */
function CastShadows({
  id,
  effects,
}: {
  readonly id: string;
  readonly effects: DesignProps[string] | undefined;
}) {
  const cast = effects === undefined ? [] : castShadows(effects);
  if (cast.length < 2) return null;
  return (
    <svg className="absolute size-0">
      <filter id={id} filterUnits="userSpaceOnUse" {...EVERYWHERE} colorInterpolationFilters="sRGB">
        {cast.map(({ id: shadow, x, y, blur, color }, index) => (
          <Fragment key={shadow}>
            <feColorMatrix in="SourceAlpha" values={tintOf(color)} />
            <feGaussianBlur stdDeviation={blur / 2} />
            <feOffset dx={x} dy={y} result={`shadow-${index}`} />
          </Fragment>
        ))}
        <feMerge>
          {cast
            .map(({ id: shadow }, index) => <feMergeNode key={shadow} in={`shadow-${index}`} />)
            .toReversed()}
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
    </svg>
  );
}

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
  const parts = runsOf(props);
  const items = listItems(props, parts);
  const runs =
    items === null ? (
      parts.map((run) => (
        <span key={run.id} style={runStyle(run)}>
          {run.text}
        </span>
      ))
    ) : (
      <DesignListLines items={items} />
    );
  const isLower = verticalAlign === "middle" || verticalAlign === "bottom";
  if (!isLower && background === undefined) return <div style={style}>{runs}</div>;
  const alignContent = verticalAlign === "middle" ? "center" : isLower ? "end" : "start";
  return (
    <div className="grid h-full" style={{ ...style, alignContent }}>
      <div>{runs}</div>
    </div>
  );
}

/** Each stroke is centered on its path. */
const Strokes = ({
  strokes,
  path,
}: {
  readonly strokes: ReadonlyArray<DesignStroke>;
  readonly path: string | ((stroke: DesignStroke) => string);
}) =>
  strokes.map((stroke) => (
    <path
      key={stroke.id}
      d={typeof path === "string" ? path : path(stroke)}
      style={{ stroke: seen(stroke.color, stroke.opacity) }}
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
  return (
    <svg className="pointer-events-none absolute top-0 left-0 size-full overflow-visible">
      <Strokes
        strokes={strokes}
        path={(stroke) => boxEdge(element.type, box, element.props.corners, outsideOf(stroke))}
      />
    </svg>
  );
}

const fillRuleOf = ({ fillRule }: DesignProps): "evenodd" | "nonzero" =>
  fillRule === "evenodd" ? "evenodd" : "nonzero";

/** What a CSS box cannot draw. A stroke is centered on the edge, wherever it is meant to be. */
function FilledShape({ node, path }: { readonly node: DesignNode; readonly path: string }) {
  const { element, box } = node;
  const { props } = element;
  const ids = useId();
  return (
    <>
      {shapePaints(props.fills, box).map((paint) => {
        if ("image" in paint) {
          const shape = { path, fillRule: fillRuleOf(props), box };
          return <ShapeImage key={paint.id} paint={paint} {...shape} />;
        }
        const isFlat = "color" in paint;
        const id = `${ids}${paint.id}`;
        return (
          <Fragment key={paint.id}>
            {isFlat ? null : <ShapeGradient id={id} paint={paint} />}
            <path
              d={path}
              style={{ fill: isFlat ? seen(paint.color, paint.opacity) : `url("#${id}")` }}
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
  paint: { gradient, line, opacity },
}: {
  readonly id: string;
  readonly paint: DesignGradientPaint;
}) {
  const { from, to, length } = line;
  const colors = svgStops(gradient).map(({ id: stop, at, color }) => (
    <stop key={stop} offset={at} style={{ stopColor: color, stopOpacity: opacity }} />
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
