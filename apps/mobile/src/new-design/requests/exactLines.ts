import {
  type ApprovalTextPart,
  type ApprovalTextLimit,
  approvalTextParts,
} from "@yunoo/client-runtime/state/thread-requests";

const WHOLE: ApprovalTextLimit = {
  length: Number.POSITIVE_INFINITY,
  namedRuns: Number.POSITIVE_INFINITY,
  tailLength: 0,
  tailNamedRuns: 0,
};

/** Past this, a word is a path or an address: it may also wrap after a « / ». */
const LONG_WORD = 34;

/** The whole text, line by line. Characters a screen would not draw are parts of their own, by name. */
export function exactLines(text: string): ReadonlyArray<ReadonlyArray<ApprovalTextPart>> {
  const lines: Array<Array<ApprovalTextPart>> = [[]];
  for (const piece of approvalTextParts(text, WHOLE).parts) {
    if (piece.named) {
      lines.at(-1)?.push(piece);
      continue;
    }
    piece.text.split("\n").forEach((line, index) => {
      if (index > 0) lines.push([]);
      if (line !== "") lines.at(-1)?.push({ text: line });
    });
  }
  return lines;
}

/**
 * A line in pieces that each stay whole on a row, so an option such as `--delete` is never cut in
 * two. A piece keeps the spaces after it: put together, the pieces are the line, sign for sign.
 */
export function unbrokenPieces(
  line: ReadonlyArray<ApprovalTextPart>,
): ReadonlyArray<ApprovalTextPart> {
  return line.flatMap((part) =>
    part.named
      ? [part]
      : (part.text.match(/^\s+|\S+\s*/g) ?? []).flatMap((word) =>
          (word.length > LONG_WORD ? word.split(/(?<=\/)(?=[^/\s])/) : [word]).map((text) => ({
            text,
          })),
        ),
  );
}
