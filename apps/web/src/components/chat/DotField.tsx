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

// Everything is keyed on the grid cell, so growing the canvas only adds cells.
function paint(canvas: HTMLCanvasElement, width: number, height: number) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const g = canvas.getContext("2d");
  if (!g) return;
  g.scale(dpr, dpr);
  for (let row = 0; row * STEP < height; row++) {
    for (let col = 0; col * STEP < width; col++) {
      const x = col * STEP;
      const y = row * STEP;
      const n = fbm(x * 0.0055, y * 0.0055);
      if (n > THRESHOLD) {
        g.fillStyle = `rgba(255,255,255,${Math.min(MAX_ALPHA, (n - THRESHOLD) * 1.9)})`;
        g.fillRect(x, y, DOT, DOT);
      } else if (chance(col, row, 1) < 0.004) {
        g.fillStyle = "rgba(255,255,255,0.22)";
        g.fillRect(x, y, DOT, DOT);
      }
      if (chance(col, row, 2) < 0.00025) {
        g.fillStyle = "rgba(255,255,255,0.35)";
        g.fillRect(x - 3, y, 7, 1.5);
        g.fillRect(x, y - 3, 1.5, 7);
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
    return observeResize(canvas, ([entry]) => {
      if (entry) paint(canvas, entry.contentRect.width, entry.contentRect.height);
    });
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="pointer-events-none absolute inset-0 -z-10 hidden size-full select-none dark:block"
    />
  );
}
