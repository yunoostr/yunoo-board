import { parse as parseYaml } from "yaml";

const HEADER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** The header of a SKILL.md, empty when there is none, and the text after it. */
export const splitSkillMarkdown = (text: string) => {
  const match = HEADER.exec(text);
  return match === null
    ? { header: "", body: text }
    : { header: match[1] ?? "", body: text.slice(match[0].length).replace(/^\r?\n/, "") };
};

/** The text `name` and `description` of a header; a field of another type, or a broken header, reads empty. */
export const skillHeaderText = (header: string) => {
  let parsed;
  try {
    parsed = parseYaml(header);
  } catch {
    return { name: "", description: "" };
  }
  const field = (key: string) => {
    if (typeof parsed !== "object" || parsed === null || !(key in parsed)) return "";
    const value: unknown = Reflect.get(parsed, key);
    return typeof value === "string" ? value.trim() : "";
  };
  return { name: field("name"), description: field("description") };
};
