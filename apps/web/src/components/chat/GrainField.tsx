const TILE = 256;
const GRAIN = 0.07;

// Glow and vignette are plain CSS so they follow the theme color.
const BACKDROP =
  "radial-gradient(ellipse 122% 65% at 50% -8%, color-mix(in srgb, var(--primary) 6%, transparent), transparent), " +
  "radial-gradient(ellipse 80% 70% at 50% 50%, transparent 40%, rgb(0 0 0 / 0.22))";

let tile: string | null | undefined;

// One signed-noise tile (white above the midpoint, black below), painted once and repeated by CSS,
// so nothing repaints on resize. Null when no 2D canvas is available.
function grainTile() {
  if (tile !== undefined) return tile;
  const canvas = document.createElement("canvas");
  canvas.width = TILE;
  canvas.height = TILE;
  const g = canvas.getContext("2d");
  if (!g) return (tile = null);
  const image = g.createImageData(TILE, TILE);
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
  return (tile = canvas.toDataURL());
}

export function GrainField() {
  const grain = grainTile();
  return (
    <div
      aria-hidden
      style={{ backgroundImage: BACKDROP }}
      className="pointer-events-none absolute inset-0 -z-10 hidden select-none dark:block"
    >
      {grain ? (
        <div
          style={{ backgroundImage: `url(${grain})`, backgroundSize: `${TILE}px ${TILE}px` }}
          className="size-full [image-rendering:pixelated]"
        />
      ) : (
        <div className="surface-grain size-full" />
      )}
    </div>
  );
}
