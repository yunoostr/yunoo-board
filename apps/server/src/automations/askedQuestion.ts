import {
  type AutomationAsked,
  type AutomationGraph,
  type AutomationQuestionPart,
  type AutomationValue,
  fitsInLine,
  hasOwnerWords,
  isAutomationReferencePart,
  isAutomationTextPart,
  isOwnerLine,
  QUESTION_LINE_BREAK,
  questionOrigin,
  valueMost,
} from "@yunoo/contracts";

type Part = AutomationQuestionPart;
type Line = ReadonlyArray<Part>;

const WORD = /[\p{L}\p{N}]/u;
/** They turn round what follows them, the owner's words included. */
const DIRECTION_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;
/** Drawn as nothing: many of them would push the words that follow out of sight, unseen. */
const INVISIBLE = /[\u00AD\u180E\u200B\u2060-\u2064\uFEFF]/g;
/** Drawn as a space, though no pattern takes them for one. */
const BLANK = /[\s\u115F\u1160\u2800\u3164\uFFA0]+/g;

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
  return [{ text: whole, from: questionOrigin(parts) }];
};

/** What the blanks at one end of a value come to: a space, or null when they end the line. */
const edgeOf = (blanks: string) =>
  QUESTION_LINE_BREAK.test(blanks) ? null : blanks === "" ? "" : " ";

/** The owner's lines: a value with lines of its own stays on the one it was put in. */
const linesOf = (parts: ReadonlyArray<Part>): ReadonlyArray<Line> => {
  const lines: Array<Array<Part>> = [[]];
  const add = (part: Part) => {
    if (part.text !== "") lines.at(-1)?.push(part);
  };
  for (const part of parts) {
    if (part.from !== undefined) {
      const text = part.text.trim();
      const before = edgeOf(part.text.slice(0, part.text.length - part.text.trimStart().length));
      const after = edgeOf(text === "" ? "" : part.text.slice(part.text.trimEnd().length));
      if (before === null) lines.push([]);
      add({ ...part, text: `${before ?? ""}${text}${after ?? ""}` });
      if (after === null) lines.push([]);
      continue;
    }
    part.text.split(QUESTION_LINE_BREAK).forEach((text, at) => {
      if (at > 0) lines.push([]);
      add({ text });
    });
  }
  return lines;
};

/** A line as a title, and whether it is there whole. */
const titleOf = (line: Line) => {
  let whole = true;
  const text = line
    .map((part, at) => {
      if (part.from === undefined) return part.text;
      const after = line.slice(at + 1);
      if (fitsInLine(part.text, after)) return part.text;
      whole = false;
      const [first = ""] = part.text.trim().split(QUESTION_LINE_BREAK);
      const shown = [...first].slice(0, valueMost(after)).join("").trimEnd();
      return `${part.text.startsWith(" ") ? " " : ""}${shown}…${part.text.endsWith(" ") ? " " : ""}`;
    })
    .join("")
    .replaceAll(DIRECTION_CONTROLS, "")
    .replaceAll(INVISIBLE, "")
    .replaceAll(BLANK, " ")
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
 * A question as the inbox shows it. Its title is the first line the owner wrote words in, or else
 * the first that is all theirs, such as "42?"; with none, the first answer of a bot, or else the
 * first value, that holds on a line; else `name`.
 */
export const askedOf = (parts: ReadonlyArray<Part>, name: string): AutomationAsked => {
  const lines = linesOf(parts);
  const short = (line: Line) => {
    const title = titleOf(line);
    return title.whole && WORD.test(title.text);
  };
  const worded = lines.findIndex(hasOwnerWords);
  const own = worded !== -1 ? worded : lines.findIndex(isOwnerLine);
  const byBot = lines.findIndex((line) => line.some((part) => part.from === "bot") && short(line));
  const at = own !== -1 ? own : byBot !== -1 ? byBot : lines.findIndex(short);
  const line = lines[at];
  if (line === undefined) return { title: name, body: joined(lines) };
  const title = titleOf(line);
  // A sentence that goes on below stays whole there, unless it is the first thing read.
  const apart = title.whole && (lines.slice(0, at).every(isBlank) || isBlank(lines[at + 1]));
  return {
    title: title.text,
    ...(own !== -1 ? {} : { titleFrom: questionOrigin(line) }),
    body: joined(apart ? lines.filter((_, index) => index !== at) : lines),
  };
};
