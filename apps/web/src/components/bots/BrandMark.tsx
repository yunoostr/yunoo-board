import { useEffect, useRef } from "react";

import { bouilleParts } from "./Bouille";
import { bouilleEngine } from "./bouilleEngine";

const TILE = "#5b7cf6";
const INK = "#121318";
const SHINE = "#ffffff";
const CHEEK = "#ff8fb1";

const PART = { transformBox: "fill-box", transformOrigin: "center" } as const;

const EYES = [
  { side: "l", x: 31 },
  { side: "r", x: 69 },
] as const;

/**
 * The Pastille icon, drawn like `yunoo-mark.svg`, with eyes that follow the mouse through
 * `bouilleEngine`. It sleeps when the mouse stops, and `still` or `prefers-reduced-motion` keep
 * the eyes centred.
 */
export function BrandMark(props: { size: number; className?: string; still?: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  const { size, still } = props;

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the engine's loop, pointer and observer are external systems
  useEffect(() => {
    const node = !still && ref.current && bouilleParts(ref.current);
    if (!node) return;
    const stop = bouilleEngine.track(node);
    bouilleEngine.update(node, { size, state: "idle", sleeps: true });
    return stop;
  }, [still, size]);

  return (
    <svg
      ref={ref}
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={props.className}
      aria-hidden
    >
      <rect width="100" height="100" rx="22.5" fill={TILE} />
      <g data-part="body">
        <ellipse data-part="cheek" style={PART} cx="14" cy="75" rx="8.6" ry="4.8" fill={CHEEK} />
        <ellipse data-part="cheek" style={PART} cx="86" cy="75" rx="8.6" ry="4.8" fill={CHEEK} />
      </g>
      <g data-part="eyes">
        {EYES.map(({ side, x }) => (
          <g key={side} data-part={`eye-${side}`} style={PART}>
            <ellipse cx={x} cy="55" rx="10.8" ry="16" fill={INK} />
            <circle cx={x - 3.4} cy="48.7" r="3.2" fill={SHINE} />
          </g>
        ))}
      </g>
    </svg>
  );
}
