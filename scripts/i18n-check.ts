#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - A one-shot CI check; synchronous Node APIs keep it small.
// Fails when a committed GT catalog drifts from the source: `gt generate --check` would write a
// different en.json, or a locale catalog's keys differ from en.json. Needs no GT credentials or network.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const APPS = ["apps/web", "apps/mobile", "apps/desktop"];
const root = NodePath.resolve(import.meta.dirname, "..");
let failed = false;

const readCatalog = (app: string, locale: string): Record<string, unknown> =>
  JSON.parse(
    NodeFS.readFileSync(
      NodePath.join(root, app, "src/i18n/translations", `${locale}.json`),
      "utf8",
    ),
  );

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

// A translation must use the variables of its English text. A catalog value that lost them, such as
// "Yunoo sur host" for `["Yunoo on ", ["host"]]`, shows the variable's name to the user.
// A plural selector may be dropped (Japanese has no singular); a select selector may not.
const variablesOf = (content: unknown): Set<string> => {
  const names = new Set<string>();
  // `content` is a string or a list of strings and nodes; a node is a variable `["name"]`, a plural
  // or select `["name", "plural", { one: content, … }]`, or an object for markup.
  const visitContent = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visitNode);
    else visitNode(value);
  };
  const visitNode = (node: unknown): void => {
    if (Array.isArray(node)) {
      if (node.length === 1 && typeof node[0] === "string") names.add(node[0]);
      else if (
        node.length === 3 &&
        (node[1] === "plural" || node[1] === "selectordinal" || node[1] === "select")
      ) {
        if (node[1] === "select" && typeof node[0] === "string") names.add(node[0]);
        Object.values(node[2] as object).forEach(visitContent);
      }
    } else if (node !== null && typeof node === "object") {
      if ("t" in node && node.t === "code") return;
      for (const [key, child] of Object.entries(node)) {
        if (key !== "t" && key !== "i" && key !== "v") visitContent(child);
      }
    }
  };
  visitContent(content);
  return names;
};
const catalogDir = (app: string) => NodePath.join(root, app, "src/i18n/translations");
let lostVariables = 0;
for (const app of APPS) {
  const english = readCatalog(app, "en");
  for (const file of NodeFS.readdirSync(catalogDir(app))) {
    const locale = file.replace(/\.json$/u, "");
    if (locale === "en") continue;
    const translated = readCatalog(app, locale);
    for (const [key, value] of Object.entries(english)) {
      if (!(key in translated)) continue;
      const expected = variablesOf(value);
      const actual = variablesOf(translated[key]);
      for (const name of expected) {
        if (actual.has(name)) continue;
        lostVariables += 1;
        console.error(
          `${app}/src/i18n/translations/${locale}.json ${key}: the variable "${name}" is missing`,
        );
      }
      for (const name of actual) {
        if (expected.has(name)) continue;
        lostVariables += 1;
        console.error(
          `${app}/src/i18n/translations/${locale}.json ${key}: the variable "${name}" is not in the English text`,
        );
      }
    }
  }
}
if (lostVariables > 0) {
  failed = true;
  console.error(
    `\n${lostVariables} variable(s) differ from the English text. A translation keeps the same variables as the English text, as ["name"] in the catalog value.`,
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
