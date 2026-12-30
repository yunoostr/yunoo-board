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

/** A row of the text as it is drawn: a line, or what follows in a line too long for one text. */
export interface ExactRow {
  /** The place of the line in the order it runs. Null for what follows of the same line. */
  readonly number: number | null;
  readonly parts: ReadonlyArray<ApprovalTextPart>;
  /** Each part stays whole on a row. Past `KEPT_WHOLE` parts, a line wraps like any other text. */
  readonly whole: boolean;
}

/** Words cost a text each to keep whole: past this many the phone would stop answering. */
const KEPT_WHOLE = 1_200;
/** What one text of a very long line holds, and what one block of rows does. */
const ROW_LENGTH = 2_000;
const BLOCK_LENGTH = 4_000;
const BLOCK_ROWS = 40;

/** Cuts a line between two words into texts of a bearable length. A word is never cut. */
function longLineRows(
  line: ReadonlyArray<ApprovalTextPart>,
): ReadonlyArray<ReadonlyArray<ApprovalTextPart>> {
  const rows: Array<Array<ApprovalTextPart>> = [[]];
  let length = 0;
  for (const part of line) {
    for (const text of part.named ? [part.text] : (part.text.match(/\S*\s*/g) ?? [])) {
      if (text === "") continue;
      const row = rows.at(-1)!;
      const before = row.at(-1);
      const afterSpace = before !== undefined && !before.named && /\s$/.test(before.text);
      if (length >= ROW_LENGTH && afterSpace) {
        rows.push([{ ...part, text }]);
        length = text.length;
        continue;
      }
      if (before !== undefined && !before.named && !part.named) {
        row[row.length - 1] = { text: before.text + text };
      } else {
        row.push({ ...part, text });
      }
      length += text.length;
    }
  }
  return rows;
}

/**
 * The whole text in blocks to draw one after the other, so that a very long one never holds the
 * phone still. Put together, the rows are the text, sign for sign.
 */
export function exactBlocks(text: string): ReadonlyArray<ReadonlyArray<ExactRow>> {
  const lines = exactLines(text);
  const blocks: Array<Array<ExactRow>> = [[]];
  let wholeLeft = KEPT_WHOLE;
  let length = 0;
  const add = (row: ExactRow) => {
    const size = row.parts.reduce((sum, part) => sum + part.text.length, 0);
    const block = blocks.at(-1)!;
    if (block.length > 0 && (block.length >= BLOCK_ROWS || length + size > BLOCK_LENGTH)) {
      blocks.push([row]);
      length = size;
      return;
    }
    block.push(row);
    length += size;
  };
  lines.forEach((line, index) => {
    const pieces = wholeLeft > 0 ? unbrokenPieces(line) : [];
    if (wholeLeft > 0 && pieces.length <= wholeLeft) {
      wholeLeft -= pieces.length;
      add({ number: index + 1, parts: pieces, whole: true });
      return;
    }
    longLineRows(line).forEach((parts, at) =>
      add({ number: at === 0 ? index + 1 : null, parts, whole: false }),
    );
  });
  return blocks;
}
