import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

// Decoding: a header is any YAML mapping; its other keys are kept as they are.
const decodeHeader = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));
// Names Windows refuses for a file or a folder, with or without an extension.
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$/i;
const FORBIDDEN = /[<>:"\\|?*\u0000-\u001f]/;

/**
 * The `/`-separated parts of a path inside a skill folder, or none when a part is empty, `.` or
 * `..`, holds a character or a name Windows refuses, or ends in a dot or a space.
 */
export const skillFileParts = (file: string): Option.Option<ReadonlyArray<string>> => {
  const parts = file.split("/");
  const valid = parts.every(
    (part) =>
      part !== "" &&
      part !== "." &&
      part !== ".." &&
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
