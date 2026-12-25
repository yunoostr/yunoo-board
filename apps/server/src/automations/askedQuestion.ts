import {
  type AutomationAsked,
  type AutomationGraph,
  type AutomationQuestionPart,
  type AutomationValue,
  isAutomationReferencePart,
  isAutomationTextPart,
} from "@yunoo/contracts";

type Part = AutomationQuestionPart;
type Line = ReadonlyArray<Part>;

const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;
const WORD = /[\p{L}\p{N}]/u;
/** A value before the owner's words is cut there, so a list that shows one line shows them too. */
const BEFORE_WORDS_MAX = 60;
const VALUE_MAX = 200;

/** Where what a step gave comes from, as the owner knows it. */
const originOf = (graph: AutomationGraph, step: string) => {
  const type =
    step === "trigger" ? graph.trigger?.type : graph.steps.find((each) => each.id === step)?.type;
  switch (type) {
    case "bot":
    case "pullRequest":
    case "issue":
      return type;
    case "issueOpened":
    case "issueChanged":
      return "issue";
    case "pullRequestOpened":
      return "pullRequest";
    default:
      return "other";
  }
};

/** A question in parts, each with who wrote it. `textOf` gives what a reference stands for. */
export const partsOf = (
  graph: AutomationGraph,
  question: AutomationValue,
  textOf: (part: AutomationValue[number]) => string,
): ReadonlyArray<Part> =>
  question.flatMap((part): ReadonlyArray<Part> => {
    const text = textOf(part);
    if (text === "") return [];
    if (isAutomationReferencePart(part)) return [{ text, from: originOf(graph, part.ref.step) }];
    return isAutomationTextPart(part) ? [{ text }] : [];
  });

/**
 * The parts with their secrets withheld. A secret that runs over two parts shows in neither: the
 * text is then one part, never said to be the owner's.
 */
export const maskedParts = (
  mask: (text: string) => string,
  parts: ReadonlyArray<Part>,
): ReadonlyArray<Part> => {
  const masked = parts.map((part) => ({ ...part, text: mask(part.text) }));
  const whole = mask(parts.map((part) => part.text).join(""));
  if (whole === masked.map((part) => part.text).join("")) return masked;
  const from = parts.some((part) => part.from === "bot")
    ? "bot"
    : (parts.find((part) => part.from !== undefined)?.from ?? "other");
  return [{ text: whole, from }];
};

/** The owner's lines: a value with lines of its own stays on the one it was put in. */
const linesOf = (parts: ReadonlyArray<Part>): ReadonlyArray<Line> => {
  const lines: Array<Array<Part>> = [[]];
  const add = (part: Part) => {
    if (part.text !== "") lines.at(-1)?.push(part);
  };
  for (const part of parts) {
    if (part.from !== undefined) {
      const text = part.text.trim();
      if (LINE_BREAK.test(/^\s*/.exec(part.text)?.[0] ?? "")) lines.push([]);
      add({ ...part, text });
      if (text !== "" && LINE_BREAK.test(/\s*$/.exec(part.text)?.[0] ?? "")) lines.push([]);
      continue;
    }
    part.text.split(LINE_BREAK).forEach((text, at) => {
      if (at > 0) lines.push([]);
      add({ text });
    });
  }
  return lines;
};

const hasWords = (part: Part | undefined) =>
  part?.from === undefined && WORD.test(part?.text ?? "");

/** A line as a title, and whether it is there whole. */
const titleOf = (line: Line) => {
  let whole = true;
  const text = line
    .map((part, at) => {
      if (part.from === undefined) return part.text;
      const [first = "", ...rest] = part.text.split(LINE_BREAK);
      const most = line.slice(at + 1).some(hasWords) ? BEFORE_WORDS_MAX : VALUE_MAX;
      const chars = [...first.trim()];
      if (rest.length === 0 && chars.length <= most) return first;
      whole = false;
      return `${chars.slice(0, most).join("").trimEnd()}…`;
    })
    .join("")
    .replaceAll(/\s+/g, " ")
    .trim();
  return { text, whole };
};

const isBlank = (line: Line | undefined) => (line ?? []).every((part) => part.text.trim() === "");

/** Lines back in parts, the owner's next to each other in one. */
const joined = (lines: ReadonlyArray<Line>): ReadonlyArray<Part> => {
  const from = lines.findIndex((line) => !isBlank(line));
  const to = lines.findLastIndex((line) => !isBlank(line));
  const parts: Array<Part> = [];
  for (const part of lines
    .slice(Math.max(from, 0), to + 1)
    .flatMap((line, at) => (at === 0 ? line : [{ text: "\n" }, ...line]))) {
    const last = parts.at(-1);
    if (last !== undefined && last.from === undefined && part.from === undefined) {
      parts[parts.length - 1] = { text: `${last.text}${part.text}` };
    } else parts.push(part);
  }
  return parts;
};

/**
 * A question as the inbox shows it. Its title is the first line the owner wrote words in; with
 * none, the first answer of a bot, or else the first value, that holds on a line; else `name`.
 */
export const askedOf = (parts: ReadonlyArray<Part>, name: string): AutomationAsked => {
  const lines = linesOf(parts);
  const short = (line: Line) => {
    const title = titleOf(line);
    return title.whole && WORD.test(title.text);
  };
  const own = lines.findIndex((line) => line.some(hasWords));
  const byBot = lines.findIndex((line) => line.some((part) => part.from === "bot") && short(line));
  const at = own !== -1 ? own : byBot !== -1 ? byBot : lines.findIndex(short);
  const line = lines[at];
  if (line === undefined) return { title: name, body: joined(lines) };
  const title = titleOf(line);
  const from = own !== -1 ? undefined : line.find((part) => part.from !== undefined)?.from;
  // A sentence that goes on below stays whole there, unless it is the first thing read.
  const apart = title.whole && (lines.slice(0, at).every(isBlank) || isBlank(lines[at + 1]));
  return {
    title: title.text,
    ...(from === undefined ? {} : { titleFrom: byBot === at ? "bot" : from }),
    body: joined(apart ? lines.filter((_, index) => index !== at) : lines),
  };
};
