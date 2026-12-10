#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - Standalone one-shot Node script.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

// Built from parts so this file does not match its own search.
const OLD = ["t", "3"].join("");
const OLD_UPPER = OLD.toUpperCase();
const UPSTREAM = `pingdotgg/${OLD}code`;
const OLD_ORG = `${OLD}tools`;

// Paths that keep their names: vendored code, prebuilt tarballs and license notices.
const KEEP_PATH = /^(\.repos\/|apps\/(mobile|web)\/deps\/|third-party-licenses\/)/;

// Files that must keep the old names: history, legal text, vendored code and the compat layer.
const SKIP = new RegExp(
  "^(" +
    [
      String.raw`\.repos/`,
      "LICENSE$",
      "README\\.md$",
      "TRADEMARK\\.md$",
      "third-party-licenses/",
      String.raw`scripts/rename-brand\.ts$`,
      String.raw`apps/server/src/persistence/Migrations/`,
      String.raw`packages/shared/src/legacy[A-Za-z]*(\.test)?\.ts$`,
      String.raw`apps/desktop/src/app/DesktopLegacyLocalStorage(\.test)?\.ts$`,
      String.raw`apps/web/index\.html$`,
      // Quotes of real posts stay word for word.
      String.raw`apps/marketing/src/lib/tweets\.ts$`,
      String.raw`.*/Vendor/`,
      String.raw`apps/mobile/deps/`,
    ].join("|") +
    ")",
);

const REPO = "https://github.com/yunoostr/yunoo-board";
const RAW = "https://raw.githubusercontent.com/yunoostr/yunoo-board/main";
const MODEL_LIST_URL = `raw.githubusercontent.com/${UPSTREAM}`;
const PLACEHOLDER = "\u0000MODEL_LIST_URL\u0000";

const upstreamReference = (kind: string, number: string) =>
  `upstream ${kind === "pull" ? "PR" : "issue"} ${number}`;

type Replacer = (substring: string, ...groups: Array<string>) => string;
// Prose (docs, eval cases, comments) cites upstream PRs and issues as text; code keeps a URL.
const UPSTREAM_REFERENCES: ReadonlyArray<readonly [RegExp, Replacer]> = [
  [
    new RegExp(
      String.raw`\[([^\]]*)\]\(https://github\.com/${UPSTREAM}/(pull|issues)/(\d+)[^)]*\)`,
      "g",
    ),
    (_match, _text, kind: string, number: string) => upstreamReference(kind, number),
  ],
  [
    new RegExp(String.raw`https://github\.com/${UPSTREAM}/(pull|issues)/(\d+)`, "g"),
    (_match, kind: string, number: string) => upstreamReference(kind, number),
  ],
  [
    new RegExp(String.raw`//(.*)https://github\.com/${UPSTREAM}/(pull|issues)/(\d+)`, "g"),
    (_match, before: string, kind: string, number: string) =>
      `//${before}${upstreamReference(kind, number)}`,
  ],
];
const isProse = (file: string) => /\.(md|ndjson)$|^evals\//.test(file);

const SPECIFIC: ReadonlyArray<readonly [RegExp, string | Replacer]> = [
  [
    new RegExp(UPSTREAM, "gi"),
    (match: string) => (match === UPSTREAM ? "yunoostr/yunoo-board" : "YunooStr/Yunoo-Board"),
  ],
  // yunoo has no domain yet: links go to the repository, example addresses to example.com.
  [new RegExp(String.raw`https://${OLD}\.codes/(install\.(sh|ps1))`, "g"), `${RAW}/scripts/$1`],
  [
    new RegExp(String.raw`https://${OLD}\.codes/schema/yunoo\.json`, "g"),
    `${RAW}/packages/shared/src/yunooProjectFile.schema.json`,
  ],
  [
    new RegExp(String.raw`https://${OLD}\.codes/docs/([a-z0-9-]+)`, "g"),
    `${REPO}/blob/main/docs/user/$1.md`,
  ],
  [new RegExp(String.raw`https://${OLD}\.codes/docs\b`, "g"), `${REPO}/tree/main/docs/user`],
  [new RegExp(String.raw`https://${OLD}\.codes/download\b`, "g"), `${REPO}#install`],
  [new RegExp(String.raw`snap-shot@${OLD}\.codes`, "g"), "snap-shot@yunoostr.github.io"],
  [new RegExp(String.raw`([A-Za-z0-9._-]+)@${OLD}\.codes`, "g"), "$1@example.com"],
  [new RegExp(String.raw`https://preview\.${OLD}\.codes`, "g"), "https://preview.example.com"],
  [new RegExp(`@${OLD_ORG}/`, "g"), "@yunoo/"],
  [new RegExp(`com\\.${OLD_ORG}\\.nitrotrial`, "g"), "dev.yunoo.nitro"],
  [new RegExp(`com/${OLD_ORG}/nitrotrial`, "g"), "dev/yunoo/nitro"],
  [new RegExp(`com\\.${OLD_ORG}\\.${OLD}code`, "g"), "dev.yunoo.app"],
  [new RegExp(`com\\.${OLD_ORG}\\.${OLD_UPPER}Code`, "g"), "dev.yunoo.App"],
  [new RegExp(`com\\.${OLD_ORG}`, "g"), "dev.yunoo"],
  [new RegExp(`(?<![\\w.])com/${OLD_ORG}`, "g"), "dev/yunoo"],
  [new RegExp(`hello@${OLD_ORG}\\.com`, "g"), "yunoostr@users.noreply.github.com"],
  [new RegExp(`https://${OLD_ORG}\\.com`, "g"), "https://github.com/yunoostr/yunoo-board"],
  [new RegExp(`(?<![A-Za-z0-9])(${OLD_ORG}|${OLD_UPPER}Tools)(?![A-Za-z0-9 ])`, "g"), "yunoostr"],
];

// Names and prose that need a human decision, so the generic rule leaves them alone.
const MANUAL = new RegExp(
  `(${OLD_UPPER} (Connect|Tools|Chat)|${OLD}\\\\?\\.codes|${OLD}dotgg|${OLD_UPPER}CODE_|${OLD_UPPER}CODE")`,
  "y",
);

const MARKED = new RegExp(
  `\u0001(${OLD}|${OLD_UPPER})([-_]?[cC]ode(?![a-z])|CODE(?![A-Z])|_CODE(?![A-Z])| Code(?![a-z])|-Code(?![a-z]))?`,
  "g",
);

const isBase64Run = (text: string, index: number) => {
  const base64 = /[A-Za-z0-9+/=]/;
  let start = index;
  let end = index;
  while (start > 0 && base64.test(text[start - 1]!)) start--;
  while (end < text.length && base64.test(text[end]!)) end++;
  const run = text.slice(start, end);
  // Paths also run long through `/`, but base64 rarely has a short stretch between slashes, and
  // long identifiers have no `+`, `=` or digits besides the brand's own.
  return (
    run.length >= 60 &&
    ((run.match(/[0-9]/g)?.length ?? 0) >= 3 || /=/.test(run)) &&
    (/[+=]/.test(run) || run.split("/").some((part) => part.length >= 30))
  );
};

/** Rewrites each old brand token in `text` to its yunoo spelling, keeping the casing style. */
export function renameBrand(text: string, file = ""): string {
  let out = text.replaceAll(MODEL_LIST_URL, PLACEHOLDER);
  const references = isProse(file) ? UPSTREAM_REFERENCES.slice(0, 2) : UPSTREAM_REFERENCES.slice(2);
  for (const [pattern, replacement] of references) out = out.replace(pattern, replacement);
  for (const [pattern, replacement] of SPECIFIC) {
    out =
      typeof replacement === "string"
        ? out.replace(pattern, replacement)
        : out.replace(pattern, replacement as Replacer);
  }
  const escapes = /\.(c|m)?(ts|tsx|js|jsx|json|ndjson)$/.test(file);
  out = out.replace(/[tT]3/g, (match, index: number, whole: string) => {
    const left = index === 0 ? "" : whole[index - 1]!;
    if (/[0-9]/.test(left) || /[0-9]/.test(whole[index + 2] ?? "")) return match;
    // In code and JSON a lone backslash escapes the `t`, as in "\t3".
    if (escapes && left === "\\" && whole[index - 2] !== "\\" && match === OLD) return match;
    // Versions of patched packages, such as a `-<name>.21` suffix, name tarballs that cannot change.
    if (/^\.[0-9]/.test(whole.slice(index + 2, index + 4))) return match;
    // "\nT3" is a newline escape, not camelCase.
    const escaped = escapes && /[a-z]/.test(left) && whole[index - 2] === "\\";
    const camel = match === OLD_UPPER && /[a-z]/.test(left) && !escaped;
    if (escaped && match === OLD_UPPER) return match;
    if (/[A-Za-z]/.test(left) && !camel) return match;
    MANUAL.lastIndex = index;
    if (MANUAL.test(whole)) return match;
    if (isBase64Run(whole, index)) return match;
    return `\u0001${match}`;
  });
  out = out.replace(
    MARKED,
    (_match, token: string, code: string | undefined, index: number, whole: string) => {
      const restIndex = index + 1 + token.length + (code?.length ?? 0);
      const rest = whole.slice(restIndex, restIndex + 64);
      const left = index === 0 ? "" : whole[index - 1]!;
      if (token === OLD) return "yunoo";
      if (code === "CODE" || code === "_CODE") return "YUNOO";
      if (/^[A-Z]*_/.test(rest) && !/^[A-Z]*_[a-z]/.test(rest)) return "YUNOO";
      if (/[a-z]/.test(left)) return "Yunoo";
      if (code === "Code" || code === "_Code") return "Yunoo";
      if (code === " Code" || code === "-Code") return "yunoo";
      if (/^[A-Za-z]/.test(rest)) return "Yunoo";
      if (/^-[A-Z]/.test(rest)) return "Yunoo";
      return "yunoo";
    },
  );
  return out.replaceAll(PLACEHOLDER, MODEL_LIST_URL);
}

const git = (args: ReadonlyArray<string>, cwd: string) =>
  NodeChildProcess.spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 30 }).stdout;

function main() {
  const root = git(["rev-parse", "--show-toplevel"], process.cwd()).trim();
  const files = git(["grep", "-lI", "-i", OLD], root)
    .split("\n")
    .filter((file) => file && !SKIP.test(file));
  let changed = 0;
  for (const file of files) {
    const path = `${root}/${file}`;
    const before = NodeFS.readFileSync(path, "utf8");
    // A patch's context and removed lines must match the package it patches.
    const after = file.startsWith("patches/")
      ? before
          .split("\n")
          .map((line) => {
            if (!line.startsWith("+") || line.startsWith("+++")) return line;
            // Minified bundles reuse short names that look like the brand; only our `__` hooks move.
            return line.length > 300
              ? line.replaceAll(`__${OLD}`, "__yunoo")
              : renameBrand(line, file);
          })
          .join("\n")
      : renameBrand(before, file);
    if (after === before) continue;
    NodeFS.writeFileSync(path, after);
    changed++;
  }
  console.log(`Rewrote old brand names in ${changed} files.`);

  let moved = 0;
  for (const file of git(["ls-files"], root).split("\n")) {
    if (!file || KEEP_PATH.test(file)) continue;
    const target = renameBrand(file);
    if (target === file) continue;
    NodeFS.mkdirSync(`${root}/${target.slice(0, target.lastIndexOf("/"))}`, { recursive: true });
    NodeChildProcess.execFileSync("git", ["mv", file, target], { cwd: root });
    moved++;
  }
  console.log(`Moved ${moved} files.`);
}

if (process.argv[1]?.endsWith("rename-brand.ts")) main();
