import { memo, useEffect, useRef, type ReactNode } from "react";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

const WAVEFORM_BAR_COUNT = 24;
const WAVEFORM_BAR_IDS = Array.from({ length: WAVEFORM_BAR_COUNT }, (_, index) => String(index));
const WAVEFORM_REST_SCALE = 0.2;

export const VoiceWaveform = memo(function VoiceWaveform(props: { level: number }) {
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const barsRef = useRef<Array<HTMLSpanElement | null>>([]);
  const levelsRef = useRef(Array<number>(WAVEFORM_BAR_COUNT).fill(0));

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- updates native waveform bar styles when microphone levels arrive
  useEffect(() => {
    const levels = levelsRef.current;
    levels.copyWithin(0, 1);
    levels[levels.length - 1] = props.level;
    barsRef.current.forEach((bar, index) => {
      if (!bar) return;
      const level = levels[index] ?? 0;
      bar.style.opacity = String(0.3 + level * 0.55);
      bar.style.transform = `scaleY(${prefersReducedMotion ? 0.4 : Math.max(WAVEFORM_REST_SCALE, level)})`;
    });
  }, [prefersReducedMotion, props.level]);

  return (
    <div
      aria-hidden
      className="flex h-4 min-w-0 flex-1 items-center justify-end gap-0.5 overflow-hidden"
    >
      {WAVEFORM_BAR_IDS.map((id, index) => (
        <span
          key={id}
          ref={(bar) => {
            barsRef.current[index] = bar;
          }}
          className="h-full w-0.5 shrink-0 origin-center rounded-full bg-foreground opacity-35 transition-[transform,opacity] duration-100 ease-out motion-reduce:transition-none"
          style={{ transform: `scaleY(${prefersReducedMotion ? 0.4 : WAVEFORM_REST_SCALE})` }}
        />
      ))}
    </div>
  );
});

const WIDE_BAR_STEP = 4;
const WIDE_BAR_HEIGHT = 16;
// Enough for a composer 1600 px wide, about 20 seconds of speech.
const WIDE_LEVEL_COUNT = 400;

/** One thin line per level, newest at the end; a silent level is a dot. */
export function waveformPath(levels: readonly number[], width: number): string {
  const count = Math.min(levels.length, Math.floor(width / WIDE_BAR_STEP));
  let path = "";
  for (let index = 0; index < count; index += 1) {
    const x = width - WIDE_BAR_STEP / 2 - index * WIDE_BAR_STEP;
    const half = Math.max(0.05, ((levels[levels.length - 1 - index] ?? 0) * WIDE_BAR_HEIGHT) / 2);
    path += `M${x} ${(WIDE_BAR_HEIGHT / 2 - half).toFixed(2)}v${(half * 2).toFixed(2)}`;
  }
  return path;
}

/** The microphone's last seconds across the width it is given. One path, redrawn per level. */
export const WideVoiceWaveform = memo(function WideVoiceWaveform({ level }: { level: number }) {
  const still = useMediaQuery("(prefers-reduced-motion: reduce)");
  const svgRef = useRef<SVGSVGElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  const levelsRef = useRef(Array<number>(WIDE_LEVEL_COUNT).fill(0));
  const widthRef = useRef(0);

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- redraws the native waveform path when a microphone level arrives
  useEffect(() => {
    const levels = levelsRef.current;
    if (still) levels.fill(0.3);
    else {
      levels.copyWithin(0, 1);
      levels[levels.length - 1] = level;
    }
    pathRef.current?.setAttribute("d", waveformPath(levels, widthRef.current));
    // Without motion the lines keep their place and only their strength follows the voice.
    pathRef.current?.setAttribute("opacity", still ? String(0.35 + level * 0.65) : "1");
  }, [level, still]);

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- fits the native waveform path to the measured row width
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    return observeResize(svg, () => {
      widthRef.current = svg.clientWidth;
      pathRef.current?.setAttribute("d", waveformPath(levelsRef.current, widthRef.current));
    });
  }, []);

  return (
    <svg
      ref={svgRef}
      aria-hidden
      data-slot="voice-waveform"
      className="h-4 min-w-0 flex-1 text-muted-foreground"
    >
      <path ref={pathRef} stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
    </svg>
  );
});

/**
 * The capsule every dictation state renders in. Its height matches the composer's send button
 * or the `xs` buttons in text-field action rows.
 */
export function VoiceInputPill({
  children,
  tone = "default",
  size = "default",
  layout = "pill",
}: {
  children: ReactNode;
  tone?: "default" | "error";
  size?: "default" | "compact" | undefined;
  layout?: "pill" | "row" | undefined;
}) {
  return (
    <div
      data-slot="voice-input-pill"
      className={cn(
        "flex min-w-0 items-center gap-1.5",
        layout === "pill" && "rounded-full p-0.5 ring-1 ring-inset",
        layout === "row"
          ? "h-9 flex-1 sm:h-8"
          : size === "compact"
            ? // Phones give the capsule its own row so the field's buttons stay together below it.
              "h-7 max-sm:order-first max-sm:basis-full sm:h-6"
            : "h-9 max-w-fit grow-[1.5] basis-0 sm:h-8",
        layout === "row"
          ? null
          : tone === "error"
            ? "bg-destructive/6 text-destructive ring-destructive/24"
            : "bg-muted/48 ring-border",
      )}
    >
      {children}
    </div>
  );
}
