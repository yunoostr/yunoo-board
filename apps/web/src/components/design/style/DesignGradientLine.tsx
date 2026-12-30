import { type DesignPlace, pointOfShare } from "../designGeometry";
import type { DesignGradient } from "../designPaint";
import { zoomed } from "../DesignSelection";

const ENDS = ["from", "to"] as const;

/** Where the gradient whose settings are open starts and ends, to be moved on the drawing. */
export function DesignGradientLine({
  gradient,
  place,
}: {
  readonly gradient: DesignGradient;
  readonly place: DesignPlace;
}) {
  const [from, to] = ENDS.map((end) => pointOfShare(place, gradient[end])) as [
    { x: number; y: number },
    { x: number; y: number },
  ];
  const angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
  return (
    <div data-design-gradient className="pointer-events-none absolute">
      <div
        className="absolute h-0.5 origin-left -translate-y-1/2 bg-white ring-1 ring-primary"
        style={{
          left: zoomed(from.x),
          top: zoomed(from.y),
          width: zoomed(Math.hypot(to.x - from.x, to.y - from.y)),
          rotate: `${angle}deg`,
        }}
      />
      {ENDS.map((end) => {
        const { x, y } = end === "from" ? from : to;
        const stop = end === "from" ? gradient.stops[0]! : gradient.stops.at(-1)!;
        return (
          <div
            key={end}
            data-design-grip={`gradient-${end}`}
            // The settings keep the focus, and stay open while it is dragged.
            onMouseDown={(event) => event.preventDefault()}
            className="pointer-events-auto absolute size-4 -translate-1/2 cursor-move rounded-full border-2 border-white ring-1 ring-black/40 after:absolute after:-inset-2 pointer-coarse:after:-inset-4"
            style={{ left: zoomed(x), top: zoomed(y), backgroundColor: stop.color }}
          />
        );
      })}
    </div>
  );
}
