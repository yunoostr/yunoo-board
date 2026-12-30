import { type MemoryEntry, parseMemoryIndex } from "@yunoo/client-runtime/state/bot-memory";

/** The notes the index lists, latest first; those of one day, or without a day, stay in its order. */
export function latestNotes(index: string): ReadonlyArray<MemoryEntry> {
  // A copy: Hermes has no toSorted.
  return [...parseMemoryIndex(index)].sort((left, right) =>
    (right.date ?? "").localeCompare(left.date ?? ""),
  );
}

/** "12 December", with its year once it is another one; the file when the note has no day. */
export function noteDayText(note: MemoryEntry, locale: string, now = new Date()): string {
  // Without an hour the day would be read as midnight UTC, the day before in the Americas.
  const date = note.date === null ? null : new Date(`${note.date}T00:00`);
  if (date === null || Number.isNaN(date.getTime())) return note.path;
  return date.toLocaleDateString(locale, {
    day: "numeric",
    month: "long",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}
