/**
 * The code of an element, in HTML or in React. All that comes from the drawing is written here as a
 * value, never as code: what a text or a name says cannot become a tag, a setting or something to run.
 */
import type { CodeTag, DesignCode } from "./codeTree";

export type CodeLanguage = "html" | "jsx";
export const isCode = (format: string): format is CodeLanguage =>
  format === "html" || format === "jsx";

const STEP = "  ";
/** A style that is one image, and nothing else. */
const IMAGE_STYLE = /^url\(image:(\d+)\)$/;
const IMAGE = /^image:(\d+)$/;

/** Draws nothing, or turns the reading direction around: code says which one it is. */
const UNSEEN = /[\u00ad\u00a0\r\p{Zl}\p{Zp}]|(?![\u200c\u200d])\p{Cf}/gu;
const HTML_NAMES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "\u00a0": "&nbsp;",
};
const asHtml = (text: string) =>
  text
    .replace(/[&<>"]/g, (letter) => HTML_NAMES[letter]!)
    .replace(UNSEEN, (letter) => HTML_NAMES[letter] ?? `&#${letter.codePointAt(0)};`);

export function htmlCode({ root, images }: DesignCode, title: string): string {
  const styleOf = ({ style }: CodeTag) =>
    [...style]
      .map(([name, value]) => {
        const image = IMAGE_STYLE.exec(value)?.[1];
        return `${name}: ${image === undefined ? value : `url(${images[Number(image)]!})`}`;
      })
      .join("; ");
  /** A space or a line is part of a text: nothing is added inside of one. */
  const written = (tag: CodeTag, indent: string | null): string => {
    const attributes = [
      ...[...tag.attributes].map(([name, value]) => {
        const image = IMAGE.exec(value)?.[1];
        return [name, name === "href" && image !== undefined ? images[Number(image)]! : value];
      }),
      ...(tag.style.size === 0 ? [] : [["style", styleOf(tag)]]),
    ].map(([name, value]) => ` ${name}="${asHtml(value!)}"`);
    const inside =
      indent === null ||
      tag.style.has("white-space") ||
      tag.held.some((part) => typeof part === "string")
        ? null
        : `${indent}${STEP}`;
    const held = tag.held.map((part) =>
      typeof part === "string" ? asHtml(part) : written(part, inside),
    );
    const isOpen = inside !== null && held.length > 0;
    const content = isOpen ? `\n${held.join("\n")}\n${indent}` : held.join("");
    return `${indent ?? ""}<${tag.tag}${attributes.join("")}>${content}</${tag.tag}>`;
  };
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${asHtml(title)}</title>
  </head>
  <body style="margin: 0">
${written(root, STEP.repeat(2))}
  </body>
</html>
`;
}

const asString = (text: string) =>
  JSON.stringify(text)
    // The end of a script, for a page that would hold this code in one.
    .replaceAll("</", "<\\/")
    .replace(UNSEEN, (letter) => {
      const code = letter.codePointAt(0)!;
      const digits = code.toString(16).padStart(4, "0");
      return code > 0xffff ? `\\u{${digits}}` : `\\u${digits}`;
    });
const inCamel = (name: string) =>
  name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
/** What JSX reads as it is written. */
const PLAIN_TEXT = /^[\p{L}\p{N}]+(?:[,.:;!?]? [\p{L}\p{N}]+)*[,.:;!?]?$/u;
const PLAIN_VALUE = /^[\w .,:#%()-]*$/;

/** The name of a component, from that of the element. */
function componentName(name: string): string {
  const words = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .split(/[^A-Za-z0-9]+/)
    .map((word) => word.slice(0, 1).toUpperCase() + word.slice(1));
  const joined = words.join("").replace(/^\d+/, "").slice(0, 40);
  const kept = joined.slice(0, 1).toUpperCase() + joined.slice(1);
  // oxlint-disable-next-line yunoo/no-untranslated-copy -- the name of a function in code
  return kept === "" || kept === "React" ? "Design" : kept;
}

export function reactCode({ root, images }: DesignCode, name: string): string {
  const constant = (number: string) => `image${Number(number) + 1}`;
  const styleOf = ({ style }: CodeTag) =>
    [...style]
      .map(([setting, value]) => {
        const image = IMAGE_STYLE.exec(value)?.[1];
        const said = image === undefined ? asString(value) : `\`url(\${${constant(image)}})\``;
        // A variable keeps its name: only a setting has one in JavaScript.
        return `${setting.startsWith("--") ? asString(setting) : inCamel(setting)}: ${said}`;
      })
      .join(", ");
  const written = (tag: CodeTag, indent: string): string => {
    const attributes = [
      ...[...tag.attributes].map(([attribute, value]) => {
        const image = attribute === "href" ? IMAGE.exec(value)?.[1] : undefined;
        const said =
          image !== undefined
            ? `{${constant(image)}}`
            : PLAIN_VALUE.test(value)
              ? `"${value}"`
              : `{${asString(value)}}`;
        return ` ${inCamel(attribute)}=${said}`;
      }),
      ...(tag.style.size === 0 ? [] : [` style={{ ${styleOf(tag)} }}`]),
    ].join("");
    const open = `${indent}<${tag.tag}${attributes}`;
    if (tag.held.length === 0) return `${open} />`;
    const texts = tag.held.map((part) =>
      typeof part !== "string" ? null : PLAIN_TEXT.test(part) ? part : `{${asString(part)}}`,
    );
    const [only] = texts;
    if (texts.length === 1 && only !== null) return `${open}>${only}</${tag.tag}>`;
    // JSX takes the lines between two tags away.
    const held = tag.held.map((part, index) =>
      typeof part === "string"
        ? `${indent}${STEP}{${asString(part)}}`
        : (texts[index] ?? written(part, `${indent}${STEP}`)),
    );
    return `${open}>\n${held.join("\n")}\n${indent}</${tag.tag}>`;
  };
  const constants = images.map(
    (address, index) => `const ${constant(String(index))} = "${address}";\n`,
  );
  return `${constants.join("")}${constants.length === 0 ? "" : "\n"}export default function ${componentName(name)}() {
  return (
${written(root, STEP.repeat(2))}
  );
}
`;
}
