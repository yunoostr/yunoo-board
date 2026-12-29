/** The info string of a fence that holds a chart's figures. The format is in docs/user/html-renders.md. */
export const CHART_FENCE_LANGUAGE = "chart";

const MAX_SOURCE_LENGTH = 20_000;
const MAX_TABLE_ROWS = 200;
const MAX_TABLE_COLUMNS = 12;
const MAX_TITLE_LENGTH = 120;
const MAX_LABEL_LENGTH = 40;
const POINT_LIMITS = { bar: { min: 1, max: 31 }, line: { min: 2, max: 100 } } as const;
/** More digits than this do not survive as a JavaScript number, so the drawing would lie. */
const MAX_DIGITS = 15;

const SEPARATOR_CELL = /^:?-+:?$/;
const PLAIN_NUMBER = /^[-+\u2212]?\d+(?:\.\d+)?$/;

export interface ChartNumber {
  readonly value: number;
  /** Decimals as written, so 2.50 is not shown as 2.5. */
  readonly decimals: number;
}

export interface ChartSeries {
  readonly name: string;
  readonly values: readonly ChartNumber[];
}

export interface ChartPlot {
  readonly type: "bar" | "line";
  readonly labels: readonly string[];
  readonly series: readonly ChartSeries[];
}

export interface ParsedChart {
  readonly title: string | null;
  readonly header: readonly string[];
  /** Every row as written, padded to the header's width. */
  readonly rows: readonly (readonly string[])[];
  /** Null when the figures are readable but cannot be drawn as asked: they show as a table. */
  readonly plot: ChartPlot | null;
}

/** A `title:` or `type:` line. */
function headEntry(line: string): { key: "title" | "type"; value: string } | null {
  const colon = line.indexOf(":");
  const key = line.slice(0, Math.max(0, colon)).trim().toLowerCase();
  return key === "title" || key === "type" ? { key, value: line.slice(colon + 1).trim() } : null;
}

function splitRow(line: string): string[] {
  const inner = line.startsWith("|") ? line.slice(1).replace(/(?<!\\)\|$/, "") : line;
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|"));
}

export function parseChartNumber(text: string): ChartNumber | null {
  if (!PLAIN_NUMBER.test(text) || text.replace(/\D/g, "").length > MAX_DIGITS) return null;
  return {
    // Adding zero turns -0 into 0.
    value: Number(text.replace("\u2212", "-")) + 0,
    decimals: text.split(".")[1]?.length ?? 0,
  };
}

function plotOf(
  title: string | null,
  type: string | null,
  header: readonly string[],
  rows: readonly (readonly string[])[],
  hasSeparator: boolean,
): ChartPlot | null {
  if (!title || title.length > MAX_TITLE_LENGTH) return null;
  if (type !== "bar" && type !== "line") return null;
  if (header.length > 3 || header.some((name) => name.length > MAX_LABEL_LENGTH)) return null;
  const names = header.slice(1);
  // Without a separator line, a header of numbers is most likely a first row whose header is missing.
  if (names.some((name) => !name || (!hasSeparator && parseChartNumber(name) !== null)))
    return null;
  const limits = POINT_LIMITS[type];
  if (rows.length < limits.min || rows.length > limits.max) return null;
  const labels = rows.map((row) => row[0] ?? "");
  if (labels.some((label) => !label || label.length > MAX_LABEL_LENGTH)) return null;
  const series: ChartSeries[] = [];
  for (const [index, name] of names.entries()) {
    const values: ChartNumber[] = [];
    for (const row of rows) {
      const number = parseChartNumber(row[index + 1] ?? "");
      if (!number) return null;
      values.push(number);
    }
    series.push({ name, values });
  }
  return { type, labels, series };
}

/** Reads a chart fence. Null when some of its text would be lost by showing it as a table. */
export function parseMarkdownChart(source: string): ParsedChart | null {
  if (source.length > MAX_SOURCE_LENGTH) return null;
  const head = new Map<string, string>();
  const table: string[][] = [];
  for (const rawLine of source.split(/\r\n|\r|\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const entry = table.length === 0 ? headEntry(line) : null;
    if (entry) {
      if (head.has(entry.key)) return null;
      head.set(entry.key, entry.value);
      continue;
    }
    const cells = splitRow(line);
    if (cells.length < 2 || cells.length > MAX_TABLE_COLUMNS) return null;
    table.push(cells);
    if (table.length > MAX_TABLE_ROWS) return null;
  }
  const hasSeparator = table[1]?.every((cell) => SEPARATOR_CELL.test(cell)) ?? false;
  const [header, ...rows] = hasSeparator ? table.toSpliced(1, 1) : table;
  if (!header || rows.length === 0) return null;

  const even = rows.every((row) => row.length === header.length);
  const columns = Math.max(header.length, ...rows.map((row) => row.length));
  const pad = (cells: readonly string[]) =>
    Array.from({ length: columns }, (_, index) => cells[index] ?? "");
  const title = head.get("title") || null;
  const type = head.get("type")?.toLowerCase() ?? null;
  return {
    title,
    header: pad(header),
    rows: rows.map(pad),
    plot: even ? plotOf(title, type, header, rows, hasSeparator) : null,
  };
}

/** Round axis values that cover `values`, three or four steps apart. */
export function chartTicks(values: readonly number[]): ChartNumber[] {
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min = Math.min(0, min);
    max = Math.max(0, max) || (min < 0 ? 0 : 1);
  }
  const rough = (max - min) / 3;
  const exponent = Math.floor(Math.log10(rough));
  const magnitude = 10 ** exponent;
  const factor = [1, 2, 5].find((candidate) => candidate * magnitude >= rough) ?? 10;
  const step = factor * magnitude;
  // Read off the step: a small number's text has an exponent instead of decimals.
  const decimals = Math.max(0, -(factor === 10 ? exponent + 1 : exponent));
  const first = Math.floor(min / step);
  const last = Math.ceil(max / step);
  // Steps such as 0.1 add up to 0.30000000000000004.
  return Array.from({ length: last - first + 1 }, (_, index) => ({
    value: Number(((first + index) * step).toFixed(decimals)) + 0,
    decimals,
  }));
}
