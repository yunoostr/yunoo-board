import type { WorkflowRunDetail } from "@yunoo/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const botResult = Schema.decodeUnknownOption(
  Schema.Struct({ answers: Schema.Record(Schema.String, Schema.Json) }),
);

/** The texts a value can stand as in a question: itself, its fields, or its items in a row. */
const textsOf = (value: Schema.Json): ReadonlyArray<string> => {
  if (value === null) return [];
  if (typeof value !== "object") return [String(value).trim()];
  return [
    JSON.stringify(value),
    ...(Array.isArray(value) ? [value.join(", ")] : []),
    ...Object.values(value).flatMap(textsOf),
  ];
};

interface StepTexts {
  readonly bots: ReadonlyArray<string>;
  readonly all: ReadonlyArray<string>;
}

/** What the steps of a run gave, bots apart. Null when a part of it is not known. */
export const stepTexts = (detail: WorkflowRunDetail | null): StepTexts | null => {
  const results = detail?.steps.map((step) => step.result) ?? null;
  // The server keeps the start of a long result, as a text that ends with "…".
  if (results === null || results.some((each) => typeof each === "string" && each.endsWith("…"))) {
    return null;
  }
  return {
    bots: results.flatMap((result) =>
      Option.match(botResult(result), {
        onNone: () => [],
        onSome: ({ answers }) => textsOf(answers),
      }),
    ),
    all: results.flatMap(textsOf),
  };
};

const placesOf = (text: string, parts: ReadonlyArray<string>) =>
  [...new Set(parts)].flatMap((part) => {
    const found: Array<{ readonly from: number; readonly to: number }> = [];
    if (part === "") return found;
    for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + part.length)) {
      found.push({ from: at, to: at + part.length });
    }
    return found;
  });

/**
 * The first line of an approval, for its title, and the rest of it. When a bot is known to have
 * written that line, the title is the first one that no step of the run gave, if there is one.
 */
export function questionParts(question: string, texts: StepTexts | null) {
  const text = question.trim();
  let offset = 0;
  const lines = text.split("\n").map((raw) => {
    const line = raw.trim();
    const from = offset + raw.indexOf(line);
    offset += raw.length + 1;
    return { raw, line, from, to: from + line.length };
  });
  const [first] = lines;
  const byBot = placesOf(text, texts?.bots ?? []).some(
    (place) => first !== undefined && place.from <= first.from && first.to <= place.to,
  );
  const given = byBot ? placesOf(text, texts?.all ?? []) : [];
  const own = !byBot
    ? undefined
    : lines.find(({ line, from, to }) => {
        const inside = given.filter((place) => place.from < to && from < place.to);
        if (inside.some((place) => place.from < from || to < place.to)) return false;
        // A value put in the owner's sentence leaves words of theirs around it.
        return [...line.matchAll(/[\p{L}\p{N}]/gu)].some(
          ({ index }) =>
            !inside.some((place) => place.from <= from + index && from + index < place.to),
        );
      });
  const title = own ?? first;
  // Its sentence may go on below: the rest then keeps it whole.
  const goesOn = own !== undefined && (lines[lines.indexOf(own) + 1]?.line ?? "") !== "";
  return {
    title: title?.line ?? "",
    explanation: lines
      .filter((each) => goesOn || each !== title)
      .map((each) => each.raw)
      .join("\n")
      .trim(),
  };
}
