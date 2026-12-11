import { useEffect, useRef } from "react";

import { observeResize } from "../../lib/observeResize";

const GRAIN = 0.07;

// Glow and vignette are plain CSS so they follow the theme color; they also are the whole
// fallback when no canvas is available. The canvas only adds frozen grain on top.
const BACKDROP =
  "radial-gradient(ellipse 122% 65% at 50% -8%, color-mix(in srgb, var(--primary) 6%, transparent), transparent), " +
  "radial-gradient(ellipse 80% 70% at 50% 50%, transparent 40%, rgb(0 0 0 / 0.22))";

// Drawn at 1 CSS px per canvas px, once per size. Signed noise: white above the midpoint, black below.
function paint(canvas: HTMLCanvasElement, width: number, height: number) {
  canvas.width = Math.max(1, Math.ceil(width));
  canvas.height = Math.max(1, Math.ceil(height));
  const g = canvas.getContext("2d");
  if (!g) return;
  const image = g.createImageData(canvas.width, canvas.height);
  const pixels = new Uint32Array(image.data.buffer);
  let seed = 7;
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const d = (seed / 4294967296 - 0.5) * GRAIN;
    const alpha = Math.round(Math.abs(d) * 255);
    // Little-endian ABGR.
    pixels[i] = d > 0 ? ((alpha << 24) | 0xffffff) >>> 0 : (alpha << 24) >>> 0;
  }
  g.putImageData(image, 0, 0);
}

export function GrainField() {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- canvas pixels follow the element size, an external system
  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;
    if (!canvas.getContext("2d")) {
      canvas.remove();
      root.classList.add("surface-grain");
      return;
    }
    let size = { width: 0, height: 0 };
    let frame = 0;
    let settle = 0;
    const repaint = () => {
      frame = 0;
      paint(canvas, size.width, size.height);
    };
    const stop = observeResize(canvas, ([entry]) => {
      if (!entry) return;
      size = { width: entry.contentRect.width, height: entry.contentRect.height };
      // One repaint per frame while the size keeps moving, plus a last one once it stops.
      // The canvas stretches in between, which is fine for a static texture.
      if (!frame) frame = requestAnimationFrame(repaint);
      clearTimeout(settle);
      settle = window.setTimeout(() => {
        cancelAnimationFrame(frame);
        repaint();
      }, 120);
    });
    return () => {
      stop();
      cancelAnimationFrame(frame);
      clearTimeout(settle);
    };
  }, []);

  return (
    <div
      ref={rootRef}
      aria-hidden
      style={{ backgroundImage: BACKDROP }}
      className="pointer-events-none absolute inset-0 -z-10 hidden select-none dark:block"
    >
      <canvas ref={canvasRef} className="size-full [image-rendering:pixelated]" />
    </div>
  );
}
