import { repairClaudeFrontmatter } from "../provider/Drivers/ClaudeSkills.ts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { splitSkillMarkdown } from "@yunoo/shared/skillMarkdown";
import {
  isMap,
  isPair,
  isScalar,
  visit,
  parseDocument,
  parse as parseYaml,
  stringify as stringifyYaml,
} from "yaml";

// Decoding: a header is any YAML mapping; its other keys are kept as they are.
const decodeHeader = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));
// Names Windows refuses for a file or a folder, with or without an extension.
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$/i;
const FORBIDDEN = /[<>:"\\|?*\u0000-\u001f]/;

/**
 * What keeps a path inside a skill folder from being written: an empty part or one that leaves
 * the folder, a hidden part (`.git`), or a character or a name Windows refuses, or a part that
 * ends in a dot or a space. Null when it can be written.
 */
export const skillPathProblem = (file: string): "outside" | "hidden" | "windows-name" | null => {
  const parts = file.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return "outside";
  if (parts.some((part) => part.startsWith("."))) return "hidden";
  if (
    parts.some((part) => FORBIDDEN.test(part) || WINDOWS_RESERVED.test(part) || /[. ]$/.test(part))
  ) {
    return "windows-name";
  }
  return null;
};

/** The `/`-separated parts of a path inside a skill folder, or none when it cannot be written. */
export const skillFileParts = (file: string): Option.Option<ReadonlyArray<string>> =>
  skillPathProblem(file) === null ? Option.some(file.split("/")) : Option.none();

/**
 * A SKILL.md with `name` and `description` in its header. The other keys of `previousHeader`
 * stay; a header that does not parse is replaced.
 */
export const composeSkillMarkdown = (input: {
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly previousHeader: string;
}) => {
  let others = {};
  try {
    others = Option.getOrElse(decodeHeader(parseYaml(input.previousHeader)), () => ({}));
  } catch {
    others = {};
  }
  const header = stringifyYaml(
    { ...others, name: input.name, description: input.description },
    { lineWidth: 0 },
  );
  return `---\n${header}---\n\n${input.body.replace(/^\s*\n/, "")}`;
};

/** `next` with the line ends of `previous`: a text area hands back `\n` for a file in `\r\n`. */
export const withLineEnds = (previous: string, next: string) =>
  previous.includes("\r\n") && !next.includes("\r") ? next.replace(/\n/g, "\r\n") : next;

/** A header as a mapping: strictly, else as Claude Code repairs it; none when neither reads. */
const headerObject = (header: string) => {
  for (const text of [header, repairClaudeFrontmatter(header)]) {
    try {
      const decoded = decodeHeader(parseYaml(text) ?? {});
      if (Option.isSome(decoded)) return decoded;
    } catch {
      // The next way, or none.
    }
  }
  return Option.none<Record<string, unknown>>();
};

/** The top-level key a header fails to read on: a repeated one, or one using a lost anchor. */
const unreadableKey = (header: string) => {
  const document = parseDocument(header);
  const keyAt = (offset: number) => /^[^:\r\n]+/.exec(header.slice(offset))?.[0].trim();
  const error = document.errors[0];
  if (error !== undefined) return keyAt(error.pos[0]);
  let found: string | undefined;
  visit(document, {
    Alias(_, alias, path) {
      const pair = path[2];
      if (found === undefined && alias.resolve(document) === undefined && isPair(pair)) {
        found = isScalar(pair.key) ? String(pair.key.value) : undefined;
      }
    },
  });
  return found;
};

export type SkillHeaderField = "name" | "description";

/**
 * A SKILL.md edited: its header as it was, comments and other keys included, with only the
 * fields in `changed` written again (a file without a header gets one with both); then `body`, in
 * the old text's line ends. When the result does not read back as asked (the name and the
 * description exactly, every other key unchanged, the body whole), the key at fault instead.
 */
export const editSkillMarkdown = (input: {
  readonly previous: string;
  readonly fields: { readonly name: string; readonly description: string };
  readonly changed: ReadonlyArray<SkillHeaderField>;
  readonly body: string;
}): { readonly text: string } | { readonly unsafe: string } => {
  const old = splitSkillMarkdown(input.previous);
  const body = withLineEnds(input.previous, input.body);
  const eol = input.previous.includes("\r\n") ? "\r\n" : "\n";
  const hasHeader = !(old.header === "" && input.previous === old.body);
  let text: string;
  if (!hasHeader) {
    text =
      input.changed.length === 0
        ? body
        : composeSkillMarkdown({ ...input.fields, body, previousHeader: "" })
            .split("\n")
            .join(eol);
  } else {
    // A whole `key: value` pair, as YAML writes it, in the file's line ends.
    const pair = (key: SkillHeaderField) =>
      stringifyYaml({ [key]: input.fields[key] }, { lineWidth: 0 })
        .replace(/\n$/, "")
        .split("\n")
        .join(eol);
    let header = old.header;
    const document = parseDocument(header);
    const map = document.errors.length === 0 ? document.contents : null;
    if (isMap(map) || (map === null && document.errors.length === 0)) {
      // The parser knows where each pair starts and ends: only that text is replaced, from the
      // last pair to the first so the earlier positions hold.
      const spans = input.changed.flatMap((key) => {
        const found = isMap(map)
          ? map.items.find((item) => isScalar(item.key) && item.key.value === key)
          : undefined;
        const from = isScalar(found?.key) ? found.key.range?.[0] : undefined;
        const to =
          found?.value !== null && found?.value !== undefined
            ? found.value.range?.[1]
            : isScalar(found?.key)
              ? found.key.range?.[1]
              : undefined;
        return from === undefined || to === undefined ? [] : [{ key, from, to }];
      });
      for (const span of spans.toSorted((left, right) => right.from - left.from)) {
        const replaced = header.slice(span.from, span.to);
        // A block value takes its line end with it: it goes back, unless the value kept it as
        // its own (`|+`, `>+`) at the end of the header.
        const kept = span.to === header.length && /:[ \t]*[|>](?:[1-9]?\+|\+[1-9]?)/.test(replaced);
        const end =
          kept || !replaced.endsWith("\n") ? "" : replaced.endsWith("\r\n") ? "\r\n" : "\n";
        // An empty pair (`description:`) may hold the colon only: the rest of its line goes too.
        const rest = /^[ \t]*:/.exec(header.slice(span.to))?.[0] ?? "";
        const following = header.slice(span.to + rest.length);
        // A comment after a one-line value would fall inside a block one: it moves up to the
        // block's first line, where YAML reads it as a comment still.
        const comment = end === "" ? (/^[ \t]+#[^\r\n]*/.exec(following)?.[0] ?? "") : "";
        const written = pair(span.key);
        const lineEnd = written.indexOf(eol);
        header =
          header.slice(0, span.from) +
          (comment !== "" && lineEnd !== -1
            ? written.slice(0, lineEnd) + comment + written.slice(lineEnd)
            : written + comment) +
          end +
          following.slice(comment.length);
      }
      for (const key of input.changed) {
        if (!spans.some((span) => span.key === key)) {
          header = `${header}${header === "" ? "" : eol}${pair(key)}`;
        }
      }
    } else {
      // A header the parser refuses (`description: Use when: asked`) is edited by its lines.
      const lines = header === "" ? [] : header.split(eol);
      const indented = (line: string | undefined) => line !== undefined && /^[ \t]/.test(line);
      for (const key of input.changed) {
        const start = lines.findIndex((entry) => new RegExp(`^${key}[ \t]*:`).test(entry));
        if (start === -1) {
          lines.push(pair(key));
          continue;
        }
        // A value runs on the indented lines below, blank lines between them included.
        let end = start + 1;
        for (let next = end; next < lines.length; next++) {
          if (indented(lines[next])) end = next + 1;
          else if ((lines[next] ?? "").trim() !== "") break;
        }
        lines.splice(start, end - start, pair(key));
      }
      header = lines.join(eol);
    }
    // The header starts on the line after the opening `---`.
    const headerStart = input.previous.indexOf("\n") + 1;
    const prefix = input.previous.slice(0, input.previous.length - old.body.length);
    text =
      prefix.slice(0, headerStart) + header + prefix.slice(headerStart + old.header.length) + body;
  }
  // The net: the text reads back as asked, or nothing is written and the key at fault is named.
  const after = splitSkillMarkdown(text);
  const first = input.changed[0] ?? "description";
  if (after.body !== body) return { unsafe: first };
  if (!hasHeader && input.changed.length === 0) return { text };
  const read = headerObject(after.header);
  if (Option.isNone(read)) return { unsafe: unreadableKey(after.header) ?? first };
  // A header written anew holds both fields.
  const changed = hasHeader ? input.changed : (["name", "description"] as const);
  const wrong = changed.find((key) => read.value[key] !== input.fields[key]);
  if (wrong !== undefined) return { unsafe: wrong };
  const before = hasHeader ? headerObject(old.header) : Option.some<Record<string, unknown>>({});
  if (Option.isSome(before)) {
    const keys = new Set([...Object.keys(before.value), ...Object.keys(read.value)]);
    const moved = [...keys].find(
      (key) =>
        !changed.some((field) => field === key) &&
        JSON.stringify(before.value[key]) !== JSON.stringify(read.value[key]),
    );
    if (moved !== undefined) return { unsafe: moved };
  }
  return { text };
};
