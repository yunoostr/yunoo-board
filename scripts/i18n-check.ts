#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - A one-shot CI check; synchronous Node APIs keep it small.
// Fails when a committed GT catalog drifts from the source: `gt generate --check` would write a
// different en.json, or a locale catalog's keys differ from en.json. Needs no GT credentials or network.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { FRENCH_SAME_AS_ENGLISH, normalize } from "./i18n-french-exceptions.ts";

const APPS = ["apps/web", "apps/mobile", "apps/desktop"];
const root = NodePath.resolve(import.meta.dirname, "..");
let failed = false;

for (const app of APPS) {
  // The gt CLI runs through Node because the `.bin/gt` shim is a shell script Windows cannot spawn.
  const gt = NodeChildProcess.spawnSync(
    process.execPath,
    ["node_modules/gt/bin/main.js", "generate", "--check"],
    { cwd: NodePath.join(root, app), encoding: "utf8" },
  );
  if (gt.status !== 0) {
    failed = true;
    console.error(`${app}: catalogs are out of date\n${gt.stdout}${gt.stderr}`);
  }
}

// `gt generate` seeds a new key with its English text in every locale, so a catalog can be in sync
// with the source and still show English. French must differ from English, but for the words in
// i18n-french-exceptions.ts.
type Catalog = Record<string, unknown>;
const readCatalog = (app: string, locale: string): Catalog =>
  JSON.parse(
    NodeFS.readFileSync(
      NodePath.join(root, app, "src/i18n/translations", `${locale}.json`),
      "utf8",
    ),
  );

// The pieces of text in a catalog value, without the variables, the code and the markup around them.
const textPieces = (node: unknown): string[] => {
  if (typeof node === "string") return [node];
  if (Array.isArray(node)) {
    // A variable is `["name"]`, a plural is `["count", "plural", { one: …, other: … }]`.
    if (node.length === 1 && typeof node[0] === "string") return [];
    if (node.length === 3 && node[1] === "plural") return textPieces(node[2]);
    return node.flatMap(textPieces);
  }
  if (node !== null && typeof node === "object") {
    return Object.entries(node).flatMap(([key, value]) =>
      key === "t" || key === "i" || key === "v" ? [] : textPieces(value),
    );
  }
  return [];
};
const isCode = (node: unknown): boolean =>
  typeof node === "object" &&
  node !== null &&
  !Array.isArray(node) &&
  "t" in node &&
  node.t === "code";
const withoutCode = (node: unknown): unknown =>
  Array.isArray(node) ? node.filter((child) => !isCode(child)).map(withoutCode) : node;

let untranslated = 0;
for (const app of APPS) {
  const english = readCatalog(app, "en");
  const french = readCatalog(app, "fr");
  for (const [key, value] of Object.entries(english)) {
    if (JSON.stringify(french[key]) !== JSON.stringify(value)) continue;
    const words = textPieces(withoutCode(value)).filter((piece) => /\p{L}/u.test(piece));
    if (words.every((piece) => FRENCH_SAME_AS_ENGLISH.has(normalize(piece)))) continue;
    untranslated += 1;
    console.error(`${app}/src/i18n/translations/fr.json ${key}: ${JSON.stringify(value)}`);
  }
}
if (untranslated > 0) {
  failed = true;
  console.error(
    `\n${untranslated} French text(s) are still the English source. Translate them in the fr.json listed above, ` +
      "or, if French writes the word the same way, add it to scripts/i18n-french-exceptions.ts.",
  );
}

if (failed) {
  console.error(
    "\nRun `vp run i18n:generate` in the app, then translate any new keys in every locale catalog.",
  );
  process.exitCode = 1;
} else {
  console.log(`i18n catalogs match the source in ${APPS.join(", ")}.`);
}
