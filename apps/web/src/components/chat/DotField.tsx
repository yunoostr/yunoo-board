import { useEffect, useRef } from "react";

import { observeResize } from "../../lib/observeResize";

const STEP = 7;
const DOT = 2;
const THRESHOLD = 0.53;
const MAX_ALPHA = 0.42;

const lattice = (() => {
  let seed = 7;
  return Array.from({ length: 512 }, () => (seed = (seed * 16807) % 2147483647) / 2147483647);
})();

const hash = (x: number, y: number) => lattice[(((x * 73856093) ^ (y * 19349663)) >>> 0) % 512]!;

// The 512-entry lattice is too coarse for rare events, so they get a full-width integer hash.
function chance(x: number, y: number, salt: number) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(salt, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

function noise(x: number, y: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = smooth(x - xi);
  const v = smooth(y - yi);
  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

const fbm = (x: number, y: number) =>
  0.6 * noise(x, y) + 0.3 * noise(x * 2.1, y * 2.1) + 0.1 * noise(x * 4.3, y * 4.3);

const LEVELS = 16;
const FILLS = Array.from(
  { length: LEVELS },
  (_, i) => `rgba(255,255,255,${(((i + 1) / LEVELS) * MAX_ALPHA).toFixed(3)})`,
);
const STRAY_FILL = "rgba(255,255,255,0.22)";
const CROSS_FILL = "rgba(255,255,255,0.35)";

// Drawn at 1 CSS px per canvas px and upscaled with pixelated rendering to stay light on retina.
// Everything is keyed on the grid cell, so growing the canvas only adds cells.
function paint(canvas: HTMLCanvasElement, width: number, height: number) {
  canvas.width = Math.ceil(width);
  canvas.height = Math.ceil(height);
  const g = canvas.getContext("2d");
  if (!g) return;
  for (let row = 0; row * STEP < height; row++) {
    for (let col = 0; col * STEP < width; col++) {
      const x = col * STEP;
      const y = row * STEP;
      const n = fbm(x * 0.0055, y * 0.0055);
      if (n > THRESHOLD) {
        const level = Math.min(
          LEVELS - 1,
          Math.floor(((n - THRESHOLD) * 1.9 * LEVELS) / MAX_ALPHA),
        );
        g.fillStyle = FILLS[level]!;
        g.fillRect(x, y, DOT, DOT);
      } else if (chance(col, row, 1) < 0.004) {
        g.fillStyle = STRAY_FILL;
        g.fillRect(x, y, DOT, DOT);
      }
      if (chance(col, row, 2) < 0.00025) {
        g.fillStyle = CROSS_FILL;
        g.fillRect(x - 3, y, 7, 1);
        g.fillRect(x, y - 3, 1, 7);
      }
    }
  }
}

export function DotField() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- canvas pixels follow the element size, an external system
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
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
    <canvas
      ref={canvasRef}
      aria-hidden
      className="pointer-events-none absolute inset-0 -z-10 hidden size-full select-none [image-rendering:pixelated] dark:block"
    />
  );
}
