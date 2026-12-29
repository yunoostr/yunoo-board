import { use, useState, type PointerEvent, type ReactNode } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { findRevealRef, MarkdownFindContext } from "./markdownFindContext";
import {
  CHART_FENCE_LANGUAGE,
  chartTicks,
  parseChartNumber,
  parseMarkdownChart,
  type ChartNumber,
  type ChartPlot,
  type ParsedChart,
} from "./MarkdownChart.logic";
import { MarkdownTable } from "./MarkdownTable";

// The second series is the accent moved toward the text color: it stays apart from the first by
// lightness, with every theme's accent and with color blindness.
const SERIES = [
  { fill: "fill-primary", stroke: "stroke-primary", swatch: "bg-primary" },
  {
    fill: "fill-[color-mix(in_oklab,var(--primary)_40%,var(--foreground))]",
    stroke: "stroke-[color-mix(in_oklab,var(--primary)_40%,var(--foreground))]",
    swatch: "bg-[color-mix(in_oklab,var(--primary)_40%,var(--foreground))]",
  },
] as const;
const VALUE_TEXT = "fill-foreground text-sm font-medium tabular-nums";
const LABEL_TEXT = "fill-muted-foreground text-xs tabular-nums";
const PLOT_HEIGHT = 132;
const BAR_GAP = 2;
/** In rem: with less than this, bars or a line say nothing next to their values. */
const MIN_DRAWING_WIDTH = 4;

type FormatNumber = (number: ChartNumber) => string;

const NARROW_CHARACTER = /[ \u00a0\u202f.,:;'|!()ijlrtf]/;
const WIDE_CHARACTER = /[mwMW@%\u2010-\u2e7f]/;

/** The room a text needs, estimated on the wide side so that texts are neither cut nor touching. */
function textWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const character of text) {
    if (NARROW_CHARACTER.test(character)) width += 0.42;
    else if (WIDE_CHARACTER.test(character)) width += 1;
    else if (character > "\u10ff") width += 1.05;
    else width += /[A-Z]/.test(character) ? 0.78 : 0.66;
  }
  return width * fontSize;
}

const widest = (texts: readonly string[], fontSize: number) =>
  Math.max(...texts.map((text) => textWidth(text, fontSize)));

/** An upright bar between two x, from `base` to `tip`, rounded at the tip only. */
function barPath(start: number, end: number, base: number, tip: number): string {
  const radius = Math.min(4, Math.abs(base - tip), (end - start) / 2);
  const shoulder = tip + Math.sign(base - tip) * radius;
  return `M${start},${base}V${shoulder}Q${start},${tip} ${start + radius},${tip}H${end - radius}Q${end},${tip} ${end},${shoulder}V${base}Z`;
}

interface DrawingProps {
  readonly plot: ChartPlot;
  readonly width: number;
  /** The root font size, so the drawing follows the text size setting. */
  readonly rem: number;
  readonly format: FormatNumber;
}

function Drawing({
  width,
  height,
  children,
  ...props
}: {
  width: number;
  height: number;
  children: ReactNode;
  onPointerDown?: (event: PointerEvent<SVGSVGElement>) => void;
  onPointerMove?: (event: PointerEvent<SVGSVGElement>) => void;
  onPointerLeave?: (event: PointerEvent<SVGSVGElement>) => void;
}) {
  return (
    <svg
      {...props}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="block touch-pan-y overflow-visible"
    >
      {children}
    </svg>
  );
}

function barScale(plot: ChartPlot) {
  const values = plot.series.flatMap((series) => series.values.map((number) => number.value));
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  return { min, span: max - min || 1 };
}

type BarPlan =
  | { readonly kind: "columns"; readonly slot: number; readonly barWidth: number }
  | {
      readonly kind: "rows";
      readonly labels: "beside" | "above";
      readonly values: "tip" | "above";
      /** The bars' span. */
      readonly left: number;
      readonly right: number;
    };

/** What the values written past the bars' tips on one side need. */
const valueRoom = (texts: readonly string[], rem: number) =>
  texts.length > 0 ? widest(texts, 0.875 * rem) + 8 : 0;

/** The first arrangement where every value and label shows whole, or null when none does. */
function planBars({ plot, width, rem, format }: DrawingProps): BarPlan | null {
  const slot = width / plot.labels.length;
  const count = plot.series.length;
  const barWidth = Math.min(3.5 * rem, (slot - 8 - (count - 1) * BAR_GAP) / count);
  const numbers = plot.series.flatMap((series) => series.values);
  const valueWidth = widest(numbers.map(format), 0.875 * rem);
  const labelWidth = widest(plot.labels, 0.75 * rem);
  if (valueWidth <= (count === 1 ? slot - 6 : barWidth - 2) && labelWidth <= slot - 8) {
    return { kind: "columns", slot, barWidth };
  }
  const start = valueRoom(numbers.filter((number) => number.value < 0).map(format), rem);
  const end = valueRoom(numbers.filter((number) => number.value >= 0).map(format), rem);
  const room = width - start - end - MIN_DRAWING_WIDTH * rem;
  const beside = labelWidth + 12;
  if (beside <= width * 0.35 && beside <= room) {
    return {
      kind: "rows",
      labels: "beside",
      values: "tip",
      left: beside + start,
      right: width - end,
    };
  }
  if (labelWidth > width) return null;
  if (room >= 0) {
    return { kind: "rows", labels: "above", values: "tip", left: start, right: width - end };
  }
  if (valueWidth > width) return null;
  return { kind: "rows", labels: "above", values: "above", left: 0, right: width };
}

function Columns({
  plot,
  width,
  rem,
  format,
  plan: { slot, barWidth },
}: DrawingProps & { readonly plan: Extract<BarPlan, { kind: "columns" }> }) {
  const { min, span } = barScale(plot);
  const top = 1.5 * rem;
  const bottom = top + PLOT_HEIGHT + (min < 0 ? 1.5 * rem : 0);
  const y = (value: number) => top + ((min + span - value) / span) * PLOT_HEIGHT;
  const count = plot.series.length;
  const group = count * barWidth + (count - 1) * BAR_GAP;
  return (
    <Drawing width={width} height={bottom + 1.5 * rem}>
      {plot.series.map((series, seriesIndex) =>
        series.values.map((number, index) => {
          const start = slot * index + (slot - group) / 2 + seriesIndex * (barWidth + BAR_GAP);
          const tip = y(number.value);
          return (
            // oxlint-disable-next-line react/no-array-index-key -- a finished chart's points do not move
            <g key={`${seriesIndex}-${index}`}>
              <path
                d={barPath(start, start + barWidth, y(0), tip)}
                className={SERIES[seriesIndex]?.fill}
              />
              <text
                x={start + barWidth / 2}
                y={number.value < 0 ? tip + 1.05 * rem : tip - 0.45 * rem}
                textAnchor="middle"
                className={VALUE_TEXT}
              >
                {format(number)}
              </text>
            </g>
          );
        }),
      )}
      <line x1={0} x2={width} y1={y(0)} y2={y(0)} className="stroke-border" />
      {plot.labels.map((label, index) => (
        <text
          // oxlint-disable-next-line react/no-array-index-key -- a finished chart's points do not move
          key={index}
          x={slot * (index + 0.5)}
          y={bottom + 1.15 * rem}
          textAnchor="middle"
          className={LABEL_TEXT}
        >
          {label}
        </text>
      ))}
    </Drawing>
  );
}

function Rows({
  plot,
  width,
  rem,
  format,
  plan,
}: DrawingProps & { readonly plan: Extract<BarPlan, { kind: "rows" }> }) {
  const { min, span } = barScale(plot);
  const count = plot.series.length;
  const { left, right } = plan;
  const beside = plan.labels === "beside";
  const x = (value: number) => left + ((value - min) / span) * (right - left);
  const thickness = (count === 1 ? 1 : 0.875) * rem;
  const labelHeight = beside ? 0 : 1.25 * rem;
  const valueHeight = plan.values === "above" ? 1.25 * rem : 0;
  const bars = count * (valueHeight + thickness) + (count - 1) * BAR_GAP;
  const gap = 0.625 * rem;
  const pitch = labelHeight + bars + gap;
  const height = pitch * plot.labels.length;
  return (
    <Drawing width={width} height={height}>
      {plot.labels.map((label, index) => {
        const top = pitch * index;
        return (
          // oxlint-disable-next-line react/no-array-index-key -- a finished chart's points do not move
          <g key={index}>
            <text
              x={0}
              y={beside ? top + bars / 2 + 0.27 * rem : top + 0.9 * rem}
              className={LABEL_TEXT}
            >
              {label}
            </text>
            {/* Beside the bars only, so that it crosses no text above them. */}
            {valueHeight > 0 ? null : (
              <line
                x1={x(0)}
                x2={x(0)}
                y1={top + labelHeight}
                y2={top + labelHeight + bars + (beside && index < plot.labels.length - 1 ? gap : 0)}
                className="stroke-border"
              />
            )}
            {plot.series.map((series, seriesIndex) => {
              const number = series.values[index]!;
              const start =
                top + labelHeight + valueHeight + seriesIndex * (valueHeight + thickness + BAR_GAP);
              const tip = x(number.value);
              const negative = number.value < 0;
              return (
                // oxlint-disable-next-line react/no-array-index-key -- two series may share a name
                <g key={seriesIndex}>
                  {/* The matrix swaps x and y, so the bar lies down. */}
                  <path
                    d={barPath(start, start + thickness, x(0), tip)}
                    transform="matrix(0 1 1 0 0 0)"
                    className={SERIES[seriesIndex]?.fill}
                  />
                  {valueHeight > 0 ? (
                    <line
                      x1={x(0)}
                      x2={x(0)}
                      y1={start}
                      y2={start + thickness}
                      className="stroke-border"
                    />
                  ) : null}
                  <text
                    {...(valueHeight > 0
                      ? { x: 0, y: start - 0.3 * rem }
                      : {
                          x: negative ? tip - 6 : tip + 6,
                          y: start + thickness / 2 + 0.31 * rem,
                          textAnchor: negative ? "end" : "start",
                        })}
                    className={VALUE_TEXT}
                  >
                    {format(number)}
                  </text>
                </g>
              );
            })}
          </g>
        );
      })}
    </Drawing>
  );
}

/** The room for a line and its texts, or null when they do not all show whole. */
function planLine({ plot, width, rem, format }: DrawingProps) {
  const numbers = plot.series.flatMap((series) => series.values);
  const ticks = chartTicks(numbers.map((number) => number.value));
  const tickTexts = ticks.map(format);
  const axis = widest(tickTexts, 0.75 * rem) + 8;
  const labelRoom = widest(plot.labels, 0.75 * rem);
  const room = valueRoom(numbers.map(format), rem);
  if (
    width - axis - 16 < MIN_DRAWING_WIDTH * rem ||
    labelRoom > width ||
    // The legend writes a value after its color.
    room + 1.25 * rem > width
  ) {
    return null;
  }
  const last = plot.labels.length - 1;
  const labelled = plot.series.length === 1 && room <= (width - axis - room) / last;
  // Room for half of the first and last values, so that none covers the axis.
  const inset = labelled ? room / 2 : 8;
  const slot = (width - axis - 2 * inset) / last;
  return { kind: "line", ticks, tickTexts, axis, labelRoom, labelled, inset, slot } as const;
}

type LinePlan = NonNullable<ReturnType<typeof planLine>>;

function Lines({
  plot,
  width,
  rem,
  format,
  plan,
}: DrawingProps & {
  readonly plan: LinePlan;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const { ticks, tickTexts, axis, labelRoom, labelled, inset, slot } = plan;
  const last = plot.labels.length - 1;
  const low = ticks[0]!.value;
  const high = ticks.at(-1)!.value;
  const x = (index: number) => axis + inset + slot * index;
  // Keeps a centered text inside the drawing.
  const centered = (index: number, textRoom: number) =>
    Math.min(width - textRoom / 2, Math.max(textRoom / 2, x(index)));
  const top = (labelled ? 1.5 : 0.5) * rem;
  const bottom = top + PLOT_HEIGHT;
  const y = (value: number) => top + ((high - value) / (high - low)) * PLOT_HEIGHT;
  // Too many values to write them all: the line above the drawing gives those of one point.
  const shown = Math.min(picked ?? last, last);
  const labelStep = Math.max(1, Math.ceil((labelRoom * 1.5 + 12) / slot));
  const pick = (event: PointerEvent<SVGSVGElement>) => {
    const offset = event.clientX - event.currentTarget.getBoundingClientRect().left;
    setPicked(Math.min(last, Math.max(0, Math.round((offset - x(0)) / slot))));
  };
  // Straight segments: a smoothed line would show values nobody gave.
  const path = (values: readonly ChartNumber[]) =>
    values.map((number, index) => `${index ? "L" : "M"}${x(index)},${y(number.value)}`).join("");

  return (
    <>
      {labelled ? null : (
        <Legend plot={plot} label={plot.labels[shown]!}>
          {(values) => format(values[shown]!)}
        </Legend>
      )}
      <Drawing
        width={width}
        height={bottom + 1.5 * rem}
        {...(labelled
          ? {}
          : {
              onPointerDown: pick,
              onPointerMove: pick,
              onPointerLeave: (event: PointerEvent<SVGSVGElement>) => {
                // A lifted finger keeps its point; there is nothing hovering to read it under.
                if (event.pointerType === "mouse") setPicked(null);
              },
            })}
      >
        {/* Without a fill, empty parts of the drawing would not get the pointer in every browser. */}
        <rect width={width} height={bottom + 1.5 * rem} fill="transparent" />
        {ticks.map((tick, index) => (
          <g key={tick.value}>
            <line
              x1={axis}
              x2={width}
              y1={y(tick.value)}
              y2={y(tick.value)}
              className="stroke-border"
            />
            <text
              x={axis - 8}
              y={y(tick.value) + 0.26 * rem}
              textAnchor="end"
              className={LABEL_TEXT}
            >
              {tickTexts[index]}
            </text>
          </g>
        ))}
        {labelled ? null : (
          <line
            x1={x(shown)}
            x2={x(shown)}
            y1={top}
            y2={bottom}
            className="stroke-muted-foreground/60"
          />
        )}
        {plot.series.map((series, seriesIndex) => (
          // oxlint-disable-next-line react/no-array-index-key -- two series may share a name
          <g key={seriesIndex}>
            <path
              d={path(series.values)}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              className={SERIES[seriesIndex]?.stroke}
            />
            {series.values.map((number, index) =>
              labelled || index === shown ? (
                <circle
                  // oxlint-disable-next-line react/no-array-index-key -- a finished chart's points do not move
                  key={index}
                  cx={x(index)}
                  cy={y(number.value)}
                  r={4}
                  strokeWidth={2}
                  className={cn("stroke-background", SERIES[seriesIndex]?.fill)}
                />
              ) : null,
            )}
          </g>
        ))}
        {labelled
          ? plot.series[0]!.values.map((number, index) => {
              const text = format(number);
              return (
                <text
                  // oxlint-disable-next-line react/no-array-index-key -- a finished chart's points do not move
                  key={index}
                  x={centered(index, textWidth(text, 0.875 * rem))}
                  y={y(number.value) - 0.65 * rem}
                  textAnchor="middle"
                  strokeWidth={4}
                  // Clears the grid line a value may sit on.
                  className={cn(VALUE_TEXT, "stroke-background [paint-order:stroke]")}
                >
                  {text}
                </text>
              );
            })
          : null}
        {plot.labels.map((label, index) =>
          (last - index) % labelStep === 0 ? (
            <text
              // oxlint-disable-next-line react/no-array-index-key -- a finished chart's points do not move
              key={index}
              x={centered(index, textWidth(label, 0.75 * rem))}
              y={bottom + 1.25 * rem}
              textAnchor="middle"
              className={LABEL_TEXT}
            >
              {label}
            </text>
          ) : null,
        )}
      </Drawing>
    </>
  );
}

function Legend({
  plot,
  label,
  children,
}: {
  plot: ChartPlot;
  label?: string;
  children?: (values: readonly ChartNumber[]) => string;
}) {
  return (
    <div className="mb-1.5 text-xs text-muted-foreground">
      {/* Its own line, so names of different lengths do not move the rest. */}
      {label === undefined ? null : <div>{label}</div>}
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {plot.series.map((series, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- two series may share a name
          <span key={index} className="inline-flex items-center gap-1.5">
            <span className={cn("size-2 shrink-0 rounded-xs", SERIES[index]?.swatch)} />
            {series.name}
            {children ? (
              <span className="font-medium whitespace-nowrap text-foreground tabular-nums">
                {children(series.values)}
              </span>
            ) : null}
          </span>
        ))}
      </div>
    </div>
  );
}

function PlotDrawing(props: DrawingProps & { readonly plan: BarPlan | LinePlan }) {
  const { plan, ...drawing } = props;
  switch (plan.kind) {
    case "line":
      return <Lines {...drawing} plan={plan} />;
    case "columns":
      return <Columns {...drawing} plan={plan} />;
    case "rows":
      return <Rows {...drawing} plan={plan} />;
  }
}

/**
 * This table only shows where room is short. A narrow gap, and labels that may break, leave the
 * amounts their width. Two amounts per row would leave the labels too little, so those scroll.
 */
const TIGHT_TABLE =
  "[&_:is(th,td):first-child]:min-w-11 [&_:is(th,td):first-child]:pe-1! [&_:is(th,td):first-child]:wrap-anywhere! [&_:is(th,td):last-child]:ps-1!";

/** The drawing, or `table` where there is no room for one that shows every amount whole. */
function PlotFigure({ plot, table }: { plot: ChartPlot; table: ReactNode }) {
  const locale = useFormattingLocale();
  const [box, setBox] = useState<{ width: number; rem: number } | null>(null);
  const measure = (element: HTMLDivElement | null) => {
    if (!element) return;
    const read = () => {
      const width = element.clientWidth;
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setBox((current) =>
        current?.width === width && current.rem === rem ? current : { width, rem },
      );
    };
    read();
    return observeResize(element, read);
  };
  const format: FormatNumber = ({ value, decimals }) =>
    value.toLocaleString(locale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  const drawing = box && box.width > 0 ? { plot, ...box, format } : null;
  const plan = drawing && (plot.type === "bar" ? planBars(drawing) : planLine(drawing));
  return (
    // The width counts only where the text sets the width, as in a person's message bubble, so that
    // a short title does not squeeze the drawing. Elsewhere this fills its container. Its content
    // has no say in the width, or a table and a drawing could take turns.
    <div ref={measure} className="w-[min(18rem,60vw)] max-w-full min-w-full contain-inline-size">
      {drawing && !plan ? (
        <MarkdownTable className={plot.series.length === 1 ? TIGHT_TABLE : undefined}>
          {table}
        </MarkdownTable>
      ) : (
        <>
          {drawing && plan ? (
            // The hidden table says the same to screen readers and to a copy.
            <div aria-hidden dir="ltr" className="select-none">
              {plot.type === "bar" && plot.series.length > 1 ? <Legend plot={plot} /> : null}
              <PlotDrawing {...drawing} plan={plan} />
            </div>
          ) : null}
          {/* Not sr-only: a copy leaves that class out, and this is where it finds the figures. */}
          <div className="absolute top-0 size-px overflow-hidden whitespace-nowrap [clip-path:inset(50%)]">
            <table>{table}</table>
          </div>
        </>
      )}
    </div>
  );
}

function ChartTableContent({ chart }: { chart: ParsedChart }) {
  const align = chart.header.map((_, column) =>
    column > 0 && chart.rows.every((row) => parseChartNumber(row[column]!) !== null)
      ? ({ textAlign: "right" } as const)
      : undefined,
  );
  return (
    <>
      <thead>
        <tr>
          {chart.header.map((name, column) => (
            // oxlint-disable-next-line react/no-array-index-key -- columns are identified by position
            <th key={column} scope="col" style={align[column]}>
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {chart.rows.map((row, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- rows are identified by position
          <tr key={index}>
            {row.map((cell, column) => (
              // oxlint-disable-next-line react/no-array-index-key -- columns are identified by position
              <td key={column} style={align[column]}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </>
  );
}

/**
 * A finished ```chart fence: its drawing, else its figures as a table, else `children`, the plain
 * code block.
 */
export function MarkdownChart({ code, children }: { code: string; children: ReactNode }) {
  const [sourceShown, setSourceShown] = useState(false);
  const searching = use(MarkdownFindContext);
  const chart = parseMarkdownChart(code);
  if (!chart || (searching && sourceShown)) return children;
  return (
    <div className="relative my-[0.65rem]" data-language={CHART_FENCE_LANGUAGE}>
      <figure className="m-0" data-thread-find-ignore="">
        {chart.title === null ? null : (
          <figcaption>
            <p dir="auto" className="mt-0! mb-3! text-sm font-medium">
              {chart.title}
            </p>
          </figcaption>
        )}
        {chart.plot ? (
          <PlotFigure plot={chart.plot} table={<ChartTableContent chart={chart} />} />
        ) : (
          <MarkdownTable>
            <ChartTableContent chart={chart} />
          </MarkdownTable>
        )}
      </figure>
      {searching ? (
        // Find counts matches in the fence's text, so it needs that text to land on.
        <pre ref={findRevealRef(() => setSourceShown(true))} hidden aria-hidden>
          {code}
        </pre>
      ) : null}
    </div>
  );
}
