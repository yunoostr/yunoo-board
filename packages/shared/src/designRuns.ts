/** The words of a text of a design, in parts that each have a look, and what typing changes of them. */
import type { DesignProps } from "@yunoo/contracts";

import { compareDesignSiblings } from "./designOrder.ts";

type Json = DesignProps[string];
type Settings = { readonly [key: string]: Json };

const isSettings = (value: Json | undefined): value is Settings =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export interface DesignRun {
  readonly id: string;
  readonly order: string;
  readonly text: string;
  readonly settings: Settings;
}

/** The parts of a text, in order. One this version cannot read is left out. */
export function runsOf(props: DesignProps): ReadonlyArray<DesignRun> {
  if (!isSettings(props.runs)) return [];
  return Object.entries(props.runs)
    .flatMap(([id, run]) =>
      isSettings(run) && typeof run.text === "string" && typeof run.order === "string"
        ? [{ id, order: run.order, text: run.text, settings: run }]
        : [],
    )
    .sort(compareDesignSiblings);
}
export const textOf = (props: DesignProps) =>
  runsOf(props)
    .map(({ text }) => text)
    .join("");

/** The one stretch that differs between two texts: what `next` has instead of `start` to `end`. */
export function stretch(before: string, next: string) {
  const shorter = Math.min(before.length, next.length);
  let start = 0;
  while (start < shorter && before[start] === next[start]) start++;
  let same = 0;
  while (same < shorter - start && before.at(-1 - same) === next.at(-1 - same)) same++;
  return { start, end: before.length - same, typed: next.slice(start, next.length - same) };
}

/**
 * What turns the runs of a text into `next`, as a change of its settings. Only the runs around what
 * was typed change, so the others keep their looks.
 */
export function editedRuns(props: DesignProps, next: string): Settings {
  const runs = runsOf(props);
  const before = textOf(props);
  if (before === next) return {};
  if (runs.length === 0) return { base: { order: "a0", text: next } };
  const { start, end, typed } = stretch(before, next);
  const patch: Record<string, Json> = {};
  let at = 0;
  let isTyped = false;
  for (const { id, text } of runs) {
    const [from, to] = [at, at + text.length];
    at = to;
    // The run just before the caret takes what is typed.
    const takes = !isTyped && start <= to;
    const head = text.slice(0, Math.max(0, start - from));
    const tail = text.slice(Math.max(0, end - from));
    const kept = to < start || from > end ? text : head + (takes ? typed : "") + tail;
    if (takes) isTyped = true;
    if (kept !== text) patch[id] = kept === "" ? null : { text: kept };
  }
  // Everything went at once: one run stays for what comes next.
  if (next !== "" && Object.values(patch).filter((run) => run === null).length === runs.length) {
    return { ...patch, [runs[0]!.id]: { text: next } };
  }
  return patch;
}
