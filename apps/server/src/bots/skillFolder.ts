import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { splitSkillMarkdown } from "@yunoo/shared/skillMarkdown";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

// Decoding: a header is any YAML mapping; its other keys are kept as they are.
const decodeHeader = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));
// Names Windows refuses for a file or a folder, with or without an extension.
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$/i;
const FORBIDDEN = /[<>:"\\|?*\u0000-\u001f]/;

/**
 * The `/`-separated parts of a path inside a skill folder, or none when a part is empty, starts
 * with a dot (`..`, `.git`), holds a character or a name Windows refuses, or ends in a dot or a
 * space.
 */
export const skillFileParts = (file: string): Option.Option<ReadonlyArray<string>> => {
  const parts = file.split("/");
  const valid = parts.every(
    (part) =>
      part !== "" &&
      !part.startsWith(".") &&
      !FORBIDDEN.test(part) &&
      !WINDOWS_RESERVED.test(part) &&
      !/[. ]$/.test(part),
  );
  return valid ? Option.some(parts) : Option.none();
};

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

/**
 * A SKILL.md edited: its header as it was, comments and other keys included, with only the
 * fields in `changed` written again; then `body`, in the old text's line ends.
 */
export const editSkillMarkdown = (input: {
  readonly previous: string;
  readonly changed: { readonly name?: string; readonly description?: string };
  readonly body: string;
}) => {
  const old = splitSkillMarkdown(input.previous);
  const body = withLineEnds(input.previous, input.body);
  const fields = Object.entries(input.changed).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  if (old.header === "" && input.previous === old.body) {
    // No header to keep: one is written.
    return fields.length === 0
      ? body
      : composeSkillMarkdown({
          name: input.changed.name ?? "",
          description: input.changed.description ?? "",
          body,
          previousHeader: "",
        });
  }
  const eol = input.previous.includes("\r\n") ? "\r\n" : "\n";
  const lines = old.header === "" ? [] : old.header.split(eol);
  for (const [key, value] of fields) {
    const line = `${key}: ${stringifyYaml(value, { lineWidth: 0 }).trimEnd().split("\n").join(eol)}`;
    const start = lines.findIndex((entry) => new RegExp(`^${key}[ \t]*:`).test(entry));
    if (start === -1) {
      lines.push(line);
      continue;
    }
    // A value can run on the lines below, indented.
    let end = start + 1;
    while (end < lines.length && /^[ \t]/.test(lines[end] ?? "")) end++;
    lines.splice(start, end - start, line);
  }
  // The header starts on the line after the opening `---`.
  const headerStart = input.previous.indexOf("\n") + 1;
  const prefix = input.previous.slice(0, input.previous.length - old.body.length);
  return (
    prefix.slice(0, headerStart) +
    lines.join(eol) +
    prefix.slice(headerStart + old.header.length) +
    body
  );
};
