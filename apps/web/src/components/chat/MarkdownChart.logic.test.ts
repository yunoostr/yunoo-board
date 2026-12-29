import { describe, expect, it } from "vite-plus/test";

import { chartTicks, parseMarkdownChart } from "./MarkdownChart.logic";

const chart = (type: string, ...rows: string[]) =>
  ["title: Requests", `type: ${type}`, ...rows].join("\n");
const points = (count: number) => Array.from({ length: count }, (_, index) => `P${index} | 1`);

describe("parseMarkdownChart", () => {
  it.each([
    ["the documented form", chart("bar", "Month | Requests", "Sept. | 5", "Oct. | -8.50")],
    [
      "a Markdown table",
      chart("bar", "| Month | Requests |", "|---|---:|", "| Sept. | 5 |", "| Oct. | -8.50 |"),
    ],
  ])("draws %s", (_, source) => {
    expect(parseMarkdownChart(source)).toEqual({
      title: "Requests",
      header: ["Month", "Requests"],
      rows: [
        ["Sept.", "5"],
        ["Oct.", "-8.50"],
      ],
      plot: {
        type: "bar",
        labels: ["Sept.", "Oct."],
        series: [
          {
            name: "Requests",
            values: [
              { value: 5, decimals: 0 },
              { value: -8.5, decimals: 2 },
            ],
          },
        ],
      },
    });
  });

  it("draws two series, whose names may be years after a separator line", () => {
    const rows = ["Q1 | 1 | 2"];
    expect(
      parseMarkdownChart(chart("bar", "Quarter | 2025 | 2026", "---|---|---", ...rows))?.plot
        ?.series,
    ).toHaveLength(2);
    // Without one, the header may be missing and this may be data.
    expect(parseMarkdownChart(chart("bar", "Quarter | 2025 | 2026", ...rows))?.plot).toBeNull();
  });

  it.each([
    ["an unknown kind", chart("pie", "Month | Requests", "Sept. | 5"), ["Sept.", "5"]],
    ["no title", "type: bar\nMonth | Requests\nSept. | 5", ["Sept.", "5"]],
    ["a missing value", chart("bar", "Month | Requests", "Sept. |"), ["Sept.", ""]],
    ["a value with a unit", chart("bar", "Month | Requests", "Sept. | 5 €"), ["Sept.", "5 €"]],
    [
      "a number too long to draw exactly",
      chart("bar", "Month | Requests", "Sept. | 12345678901234567"),
      ["Sept.", "12345678901234567"],
    ],
    ["a short row", chart("bar", "Month | A | B", "Sept. | 5"), ["Sept.", "5", ""]],
    [
      "three series",
      chart("bar", "Month | A | B | C", "Sept. | 1 | 2 | 3"),
      ["Sept.", "1", "2", "3"],
    ],
    ["too many bars", chart("bar", "Month | Requests", ...points(32)), ["P0", "1"]],
    ["a line of one point", chart("line", "Month | Requests", "Sept. | 5"), ["Sept.", "5"]],
  ])("keeps the figures as a table for %s", (_, source, firstRow) => {
    const parsed = parseMarkdownChart(source);
    expect(parsed?.plot).toBeNull();
    expect(parsed?.rows[0]).toEqual(firstRow);
  });

  it("reads a long title", () => {
    const source = chart("bar", "Month | Requests", "Sept. | 5").replace(
      "title: Requests",
      `title:${" ".repeat(19_000)}x\u2028y`,
    );
    for (let block = 0; block < 100; block++) {
      expect(parseMarkdownChart(source)?.title).toBe("x\u2028y");
    }
  });

  it.each([
    ["text without columns", chart("bar", "Month | Requests", "Sept. | 5", "and so on")],
    ["another tool's chart", '{"type":"bar","data":[1,2]}'],
    ["an unknown setting", chart("bar", "color: red", "Month | Requests", "Sept. | 5")],
    ["a header alone", chart("bar", "Month | Requests")],
    ["too many rows for a table", chart("bar", "Month | Requests", ...points(201))],
    ["nothing", ""],
  ])("leaves %s as text", (_, source) => {
    expect(parseMarkdownChart(source)).toBeNull();
  });
});

describe("chartTicks", () => {
  it.each([
    [[0.1, 0.25], 2, [0.1, 0.15, 0.2, 0.25]],
    [[0, 0], 1, [0, 0.5, 1]],
    [[-3, 12], 0, [-5, 0, 5, 10, 15]],
    [[7, 7], 0, [0, 5, 10]],
    // JavaScript writes these with an exponent.
    [[0, 0.0000005], 7, [0, 0.0000002, 0.0000004, 0.0000006]],
    [[-999_999_999_999_999, 1], 0, [-1e15, -5e14, 0, 5e14]],
    [
      [999_999_999_999_990, 999_999_999_999_999],
      0,
      [999_999_999_999_990, 999_999_999_999_995, 1e15],
    ],
  ])("covers %j with %i decimals", (values, decimals, ticks) => {
    expect(chartTicks(values)).toEqual(ticks.map((value) => ({ value, decimals })));
  });
});
