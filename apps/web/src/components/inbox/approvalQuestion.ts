import type { WorkflowRunDetail } from "@yunoo/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const botResult = Schema.decodeUnknownOption(
  Schema.Struct({ answers: Schema.Record(Schema.String, Schema.Json) }),
);

/** What bots answered during a run, as its later steps put it in their text. */
export const botAnswers = (detail: WorkflowRunDetail | null) =>
  (detail?.steps ?? []).flatMap((step) =>
    Option.match(botResult(step.result), {
      onNone: () => [],
      onSome: ({ answers }) =>
        Object.values(answers).flatMap((answer) =>
          typeof answer === "string" && answer.trim() !== "" ? [answer.trim()] : [],
        ),
    }),
  );

const asks = (line: string) => /[?？؟]$/.test(line);

/**
 * The line of an approval that asks, for its title, and the rest of it. A line made only of a
 * bot's answer never is the title while there is another: a bot may ask something too.
 */
export function questionParts(question: string, answers: ReadonlyArray<string> = []) {
  const text = question.trim();
  const answered = answers.flatMap((answer) => {
    const found: Array<{ readonly from: number; readonly to: number }> = [];
    for (let at = text.indexOf(answer); at !== -1; at = text.indexOf(answer, at + answer.length)) {
      found.push({ from: at, to: at + answer.length });
    }
    return found;
  });
  let offset = 0;
  const lines = text.split("\n").map((raw) => {
    const line = raw.trim();
    const from = offset + raw.indexOf(line);
    offset += raw.length + 1;
    const own =
      line !== "" &&
      !answered.some((answer) => answer.from <= from && from + line.length <= answer.to);
    return { raw, line, own };
  });
  const own = lines.filter((each) => each.own);
  const first = own[0] ?? lines[0];
  const title =
    first !== undefined && asks(first.line)
      ? first
      : (own.findLast((each) => asks(each.line)) ?? first);
  return {
    title: title?.line ?? "",
    explanation: lines
      .filter((each) => each !== title)
      .map((each) => each.raw)
      .join("\n")
      .trim(),
  };
}
