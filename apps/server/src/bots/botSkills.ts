import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parse as parseYaml } from "yaml";

const Frontmatter = Schema.Struct({
  name: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
});
const decodeFrontmatter = Schema.decodeUnknownOption(Frontmatter);

/** The `name` and `description` of a SKILL.md header; a missing or broken header reads empty. */
export const readSkillFrontmatter = (text: string) => {
  const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  if (header === undefined) return {};
  try {
    return Option.getOrElse(decodeFrontmatter(parseYaml(header)), () => ({}));
  } catch {
    return {};
  }
};

export const skillMarkdown = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n# ${name}\n\n`;
