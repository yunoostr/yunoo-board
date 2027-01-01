// @effect-diagnostics nodeBuiltinImport:off - plain Node script CI runs against the built client.
// Fails when the code the home page must load before it can draw outgrows the limit below: every
// chunk `main` and the home route import statically. A count of built bytes, so it never flakes.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

/**
 * In KiB, minified and uncompressed. Over it? Load what the first screen does not show on demand
 * (`src/lib/chunk.ts`). Raise it only for code the first screen does show, and say so in the PR.
 */
const LIMIT_KIB = 8_390;

const distDir = NodeURL.fileURLToPath(new URL("../dist/", import.meta.url));
const assetsDir = NodePath.join(distDir, "assets");
if (!NodeFS.existsSync(assetsDir)) {
  console.error(`No web build at ${distDir}. Run the web build first.`);
  process.exit(1);
}
const chunks = NodeFS.readdirSync(assetsDir).filter((name) => name.endsWith(".js"));

/** `index.html` starts `index`, which imports `main`; the router then imports the home route. */
const FIRST_SCREEN = ["index", "main", "_chat", "_chat.index"];
const pending = FIRST_SCREEN.flatMap((name) => {
  const found = chunks.filter(
    (chunk) => chunk.startsWith(`${name}-`) && chunk.length === `${name}-12345678.js`.length,
  );
  if (found.length > 0) return found;
  console.error(`The build has no "${name}" chunk, so the first screen cannot be measured.`);
  process.exit(1);
});

const sizes = new Map<string, number>();
for (let chunk = pending.pop(); chunk !== undefined; chunk = pending.pop()) {
  if (sizes.has(chunk)) continue;
  const code = NodeFS.readFileSync(NodePath.join(assetsDir, chunk), "utf8");
  sizes.set(chunk, Buffer.byteLength(code));
  // Static imports and re-exports only: `import(` has no string right after the keyword.
  for (const [, imported] of code.matchAll(
    /(?:^|[;\n}])\s*(?:import|export)\s*(?:[\w$*{}\s,]*?from\s*)?["']\.\/([^"']+\.js)["']/g,
  )) {
    if (imported !== undefined) pending.push(imported);
  }
}

const totalKib = Math.round([...sizes.values()].reduce((sum, size) => sum + size, 0) / 1024);
const summary = `The first screen loads ${totalKib} KiB of code in ${sizes.size} chunks (limit ${LIMIT_KIB} KiB).`;
if (totalKib <= LIMIT_KIB) {
  console.log(summary);
} else {
  console.error(`${summary}\nLargest chunks:`);
  for (const [chunk, size] of [...sizes].toSorted((a, b) => b[1] - a[1]).slice(0, 15)) {
    console.error(`  ${String(Math.round(size / 1024)).padStart(6)} KiB  ${chunk}`);
  }
  console.error("See docs/internals/16_performance-regressions.md#first-screen-size.");
  process.exit(1);
}
