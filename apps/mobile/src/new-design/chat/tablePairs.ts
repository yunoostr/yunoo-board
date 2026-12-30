/** A two-column table read as pairs, or the markdown around it. */
export type TablePart =
  | { readonly kind: "markdown"; readonly offset: number; readonly markdown: string }
  | {
      readonly kind: "pairs";
      readonly offset: number;
      readonly heads: readonly [string, string];
      readonly pairs: ReadonlyArray<readonly [string, string]>;
    };

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const DELIMITER_CELL = /^:?-+:?$/;

/** The cells of a table row; null for a line that is not one. */
function cellsOf(line: string): ReadonlyArray<string> | null {
  if (!line.includes("|") || /^(?: {4}|\t)/.test(line)) return null;
  const inner = line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "");
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|"));
}

/**
 * Splits out the tables with two columns: on a phone they read better as a list. A wider table, one
 * inside a list or a quote, and one whose first column has an empty cell stay as they are written.
 */
export function splitTablePairs(markdown: string): ReadonlyArray<TablePart> {
  if (!markdown.includes("|")) return [{ kind: "markdown", offset: 0, markdown }];
  const lines = markdown.split("\n");
  const starts: number[] = [];
  let at = 0;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  const parts: TablePart[] = [];
  let from = 0;
  const pushMarkdown = (end: number) => {
    const text = lines.slice(from, end).join("\n");
    if (text.trim() !== "") parts.push({ kind: "markdown", offset: starts[from]!, markdown: text });
  };
  let fence: string | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const mark = FENCE.exec(lines[index]!)?.[1];
    if (fence !== null) {
      if (mark?.startsWith(fence)) fence = null;
      continue;
    }
    if (mark !== undefined) {
      fence = mark;
      continue;
    }
    const heads = cellsOf(lines[index]!);
    const delimiter = index + 1 < lines.length ? cellsOf(lines[index + 1]!) : null;
    if (
      heads?.length !== 2 ||
      delimiter?.length !== 2 ||
      !delimiter.every((cell) => DELIMITER_CELL.test(cell)) ||
      // A line of text right above makes it a paragraph, not a table.
      (index > from && lines[index - 1]!.trim() !== "")
    ) {
      continue;
    }
    let end = index + 2;
    const pairs: Array<readonly [string, string]> = [];
    while (end < lines.length && lines[end]!.trim() !== "") {
      const [term, detail = ""] = cellsOf(lines[end]!) ?? [lines[end]!.trim()];
      pairs.push([term ?? "", detail]);
      end += 1;
    }
    if (pairs.length === 0 || pairs.some(([term]) => term === "")) {
      index = end - 1;
      continue;
    }
    pushMarkdown(index);
    parts.push({ kind: "pairs", offset: starts[index]!, heads: [heads[0]!, heads[1]!], pairs });
    from = end;
    index = end - 1;
  }
  pushMarkdown(lines.length);
  return parts;
}
