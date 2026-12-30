import { readCopyPart } from "@yunoo/shared/designCopies";
import { T, useGT } from "gt-react";
import { ArrowRightIcon, PlayIcon, TriangleAlertIcon } from "lucide-react";
import { type PointerEvent, type RefObject, useState } from "react";

import type { DesignCameraStore } from "../designCameras";
import { uprightAround } from "../designGeometry";
import { placedOnScreen, zoomed } from "../DesignSelection";
import { type DesignNode, type DesignTree, outlinePlace } from "../designTree";
import { contains, type DesignPoint, type DesignRect, fromMiddle, pointAt } from "../designView";
import { curveBetween, linkedAmong, screensOf, topOf } from "./designLinks";

/** How far a curve leaves an edge at least before it turns, in the page's units. */
const BEND = 40;

/**
 * The links of the page, on the canvas's layer of screen pixels: an arrow from each linked element to
 * the screen it opens, and where a trial starts.
 */
export function LinkMarks({
  tree,
  start,
  isStartChosen,
  linkable,
  camera,
  canvas,
  onLink,
}: {
  readonly tree: DesignTree;
  readonly start: string | null;
  /** Someone chose the first screen. Else it is only said once there are links. */
  readonly isStartChosen: boolean;
  /** The selected element, when a hand may link it. */
  readonly linkable: string | null;
  readonly camera: DesignCameraStore | null;
  readonly canvas: RefObject<HTMLDivElement | null>;
  readonly onLink: (to: string) => void;
}) {
  const gt = useGT();
  const screens = screensOf(tree);
  const rectOf = (node: DesignNode) => uprightAround(outlinePlace(tree, node));
  const screenOf = (id: string) => screens.find(({ element }) => element.id === id);
  const links = linkedAmong(tree.top);
  const source = linkable === null ? undefined : tree.nodes.get(linkable);
  const first = start === null ? undefined : screenOf(start);
  return (
    <>
      {links.map(({ node, link }) => {
        const { id } = node.element;
        const target = screenOf(link.to);
        // A component may be drawn on a page that has none of the screens its copies open.
        if (target === undefined && readCopyPart(id) !== null) return null;
        const from = rectOf(node);
        return (
          <div key={id} data-design-screen-link={id} className="pointer-events-none">
            <div
              className={
                target === undefined
                  ? "absolute outline-1 outline-warning"
                  : "absolute outline-1 outline-primary/70"
              }
              style={placedOnScreen(outlinePlace(tree, node))}
            />
            {target === undefined ? (
              <span
                role="img"
                aria-label={gt`This link opens nothing`}
                className="absolute flex size-4.5 -translate-1/2 items-center justify-center rounded-full bg-warning text-white *:[svg]:size-3"
                style={{ left: zoomed(from.x + from.width), top: zoomed(from.y + from.height / 2) }}
              >
                <TriangleAlertIcon />
              </span>
            ) : link.to === topOf(tree, id) ? null : (
              <Arrow from={from} to={rectOf(target)} />
            )}
          </div>
        );
      })}
      {first === undefined || first.element.props.hidden === true ? null : links.length === 0 &&
        !isStartChosen ? null : (
        <span
          data-design-start={first.element.id}
          // Above the name of the screen.
          className="pointer-events-none absolute mb-6 flex items-center gap-1 whitespace-nowrap rounded-md bg-primary px-1.5 py-0.5 font-medium text-2xs text-primary-foreground *:[svg]:size-2.5"
          style={{ left: zoomed(rectOf(first).x), bottom: zoomed(-rectOf(first).y) }}
        >
          <PlayIcon />
          <T context="the first screen of a trial">Start</T>
        </span>
      )}
      {source === undefined ? null : (
        <LinkHandle
          // Another element is linked by a handle of its own.
          key={source.element.id}
          from={rectOf(source)}
          screens={screens
            .filter(({ element }) => element.id !== topOf(tree, source.element.id))
            .map((node) => ({ id: node.element.id, rect: rectOf(node) }))}
          pointOf={(event) => {
            const view = camera?.get() ?? null;
            return view === null || canvas.current === null
              ? null
              : pointAt(view, fromMiddle(canvas.current, event));
          }}
          onLink={onLink}
        />
      )}
    </>
  );
}

function Arrow({ from, to }: { readonly from: DesignRect; readonly to: DesignRect }) {
  const { path, way, start, end } = curveBetween(from, to, BEND);
  return (
    <>
      <svg aria-hidden className="absolute top-0 left-0 overflow-visible" width={1} height={1}>
        <path
          d={path}
          fill="none"
          className="origin-top-left stroke-primary"
          // The page's units, and a line of the same width at any zoom.
          style={{ transform: "scale(var(--design-zoom))" }}
          vectorEffect="non-scaling-stroke"
          strokeWidth={2}
        />
      </svg>
      <span
        className="absolute size-2.5 -translate-1/2 rounded-full border-2 border-primary bg-white"
        style={{ left: zoomed(start.x), top: zoomed(start.y) }}
      />
      <svg
        aria-hidden
        className="absolute overflow-visible"
        width={1}
        height={1}
        style={{ left: zoomed(end.x), top: zoomed(end.y) }}
      >
        <path
          d={`M${way * -7} -5L0 0L${way * -7} 5`}
          fill="none"
          className="stroke-primary"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </>
  );
}

/** What a hand pulls from the selected element to a screen. The side panel does it for the keyboard. */
function LinkHandle({
  from,
  screens,
  pointOf,
  onLink,
}: {
  readonly from: DesignRect;
  /** The screens it may open, from back to front. */
  readonly screens: ReadonlyArray<{ readonly id: string; readonly rect: DesignRect }>;
  readonly pointOf: (event: PointerEvent) => DesignPoint | null;
  readonly onLink: (to: string) => void;
}) {
  const [aim, setAim] = useState<DesignPoint | null>(null);
  const at = (point: DesignPoint | null) =>
    point === null
      ? undefined
      : screens.findLast(({ rect }) => contains(rect, { ...point, width: 0, height: 0 }));
  if (screens.length === 0) return null;
  const over = at(aim);
  return (
    <>
      {aim === null ? null : (
        <div data-design-link-aim={over?.id ?? ""} className="pointer-events-none">
          <Arrow from={from} to={over?.rect ?? { ...aim, width: 0, height: 0 }} />
          {over === undefined ? null : (
            <div
              className="absolute bg-primary/10 outline-2 outline-primary"
              style={{
                left: zoomed(over.rect.x),
                top: zoomed(over.rect.y),
                width: zoomed(over.rect.width),
                height: zoomed(over.rect.height),
              }}
            />
          )}
        </div>
      )}
      <div
        aria-hidden
        data-design-control
        data-design-link-handle
        // Clear of the handle that sizes the element.
        className="absolute ms-5 flex size-5 -translate-y-1/2 cursor-crosshair touch-none items-center justify-center rounded-full border-2 border-primary bg-white text-primary shadow-sm after:absolute after:-inset-2 pointer-fine:after:-inset-0.5 *:[svg]:size-3"
        style={{ left: zoomed(from.x + from.width), top: zoomed(from.y + from.height / 2) }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setAim(pointOf(event));
        }}
        onPointerMove={(event) => {
          if (aim !== null) setAim(pointOf(event));
        }}
        onPointerUp={(event) => {
          if (aim === null) return;
          const to = at(pointOf(event));
          setAim(null);
          if (to !== undefined) onLink(to.id);
        }}
        onPointerCancel={() => setAim(null)}
        onLostPointerCapture={() => setAim(null)}
      >
        <ArrowRightIcon />
      </div>
    </>
  );
}
