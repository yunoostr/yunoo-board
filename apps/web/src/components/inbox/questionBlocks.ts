import {
  type AutomationAsked,
  type AutomationInboxItem,
  type AutomationQuestionPart,
  fitsInLine,
  hasOwnerWords,
  QUESTION_LINE_BREAK,
  questionOrigin,
} from "@yunoo/contracts";

type Parts = ReadonlyArray<AutomationQuestionPart>;

const isBlank = (text: string) => text.trim() === "";

/** A stretch of a question: the owner's own words, or what came from elsewhere, with its origin. */
export interface QuestionBlock {
  /** The owner's words and the values among them; or one text, from elsewhere. */
  readonly parts: Parts;
  /** Absent for the owner's; "" when an older server did not say. */
  readonly from?: string;
}

/** A request's title and the rest of it. One from an older server is titled by its first line. */
export const askedIn = (
  item: Extract<AutomationInboxItem, { readonly kind: "approval" }>,
): AutomationAsked => {
  if (item.asked !== undefined) return item.asked;
  const [title = "", ...rest] = item.question.trim().split("\n");
  const text = rest.join("\n").trim();
  return { title: title.trim(), body: text === "" ? [] : [{ text, from: "" }] };
};

const linesOf = (parts: Parts): ReadonlyArray<Parts> => {
  const lines: Array<Array<AutomationQuestionPart>> = [[]];
  for (const part of parts) {
    if (part.from !== undefined) {
      lines.at(-1)?.push(part);
      continue;
    }
    part.text.split(QUESTION_LINE_BREAK).forEach((text, at) => {
      if (at > 0) lines.push([]);
      lines.at(-1)?.push({ text });
    });
  }
  return lines;
};

const textOf = (parts: Parts) => parts.map((part) => part.text).join("");

/** Without the blanks around it, as one text is trimmed. */
const trimmed = (parts: Parts): Parts => {
  const from = parts.findIndex((part) => !isBlank(part.text));
  if (from === -1) return [];
  const to = parts.findLastIndex((part) => !isBlank(part.text));
  return parts.slice(from, to + 1).map((part, at) => {
    const text = at === 0 ? part.text.trimStart() : part.text;
    return { ...part, text: at === to - from ? text.trimEnd() : text };
  });
};

/**
 * What came from elsewhere stands apart on a line where the owner wrote no words, so it never
 * reads as theirs or Yunoo's; a short value inside a sentence of the owner's stays in it.
 */
export function questionBlocks(parts: Parts): ReadonlyArray<QuestionBlock> {
  const blocks: Array<QuestionBlock> = [];
  let own: Array<AutomationQuestionPart> = [];
  const endOwn = () => {
    const words = trimmed(own);
    if (words.length > 0) blocks.push({ parts: words });
    own = [];
  };
  const setApart = (line: Parts, from: string) => {
    endOwn();
    blocks.push({ parts: [{ text: textOf(line).trim() }], from });
  };
  linesOf(parts).forEach((line, index) => {
    if (index > 0) own.push({ text: "\n" });
    const values = line.filter((part) => part.from !== undefined && !isBlank(part.text));
    if (values.length > 0 && !hasOwnerWords(line)) return setApart(line, questionOrigin(values));
    line.forEach((part, at) => {
      if (part.from === undefined || fitsInLine(part.text, line.slice(at + 1))) own.push(part);
      else setApart([part], part.from);
    });
  });
  endOwn();
  return blocks;
}
