import type {
  AutomationAsked,
  AutomationInboxItem,
  AutomationQuestionPart,
} from "@yunoo/contracts";

const LINE_BREAK = /[\n\r\v\f\u0085\u2028\u2029]/;
const isBlank = (text: string) => text.trim() === "";

/** A stretch of a question: the owner's own words, or what came from elsewhere, with its origin. */
export interface QuestionBlock {
  readonly text: string;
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

/**
 * What came from elsewhere stands apart when it has lines to itself, so none of them reads as the
 * owner's or Yunoo's; a value inside a sentence of the owner's stays in it.
 */
export function questionBlocks(
  parts: ReadonlyArray<AutomationQuestionPart>,
): ReadonlyArray<QuestionBlock> {
  const blocks: Array<QuestionBlock> = [];
  let own = "";
  const endOwn = () => {
    if (!isBlank(own)) blocks.push({ text: own.trim() });
    own = "";
  };
  parts.forEach(({ text, from }, at) => {
    const next = parts[at + 1];
    const before = own.split(LINE_BREAK).at(-1) ?? "";
    const [after = "", ...below] = next?.text.split(LINE_BREAK) ?? ["", ""];
    const isAlone = isBlank(before) && isBlank(after) && below.length > 0;
    if (from === undefined || (!isAlone && !LINE_BREAK.test(text.trim()))) {
      own += text;
      return;
    }
    endOwn();
    if (!isBlank(text)) blocks.push({ text: text.trim(), from });
  });
  endOwn();
  return blocks;
}
