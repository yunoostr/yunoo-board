import { BotMemoryPath } from "@yunoo/contracts";
import * as Schema from "effect/Schema";

export interface MemoryEntry {
  readonly title: string;
  readonly path: BotMemoryPath;
  readonly date: string | null;
}

const isMemoryPath = Schema.is(BotMemoryPath);
const MEMORY_LINK = /\[([^\]]+)\]\(\.?\/?([^)\s]+)\)/;
const ISO_DAY = /\d{4}-\d{2}-\d{2}/;

/** One entry per `MEMORY.md` line that links to a file of `memory/`. */
export function parseMemoryIndex(markdown: string): ReadonlyArray<MemoryEntry> {
  const entries: Array<MemoryEntry> = [];
  for (const line of markdown.split("\n")) {
    const link = MEMORY_LINK.exec(line);
    const path = link?.[2];
    if (link === null || path === undefined || !isMemoryPath(path)) continue;
    entries.push({
      title: link[1] ?? path,
      path,
      date: ISO_DAY.exec(line)?.[0] ?? ISO_DAY.exec(path)?.[0] ?? null,
    });
  }
  return entries;
}

/** The index as it reads: its links name files, which open from the list of notes. */
export const withoutNoteLinks = (index: string) =>
  index.replace(/\[([^\]]+)\]\((?:\.?\/)?memory\/[^)\s]+\)/g, "$1");
