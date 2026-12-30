/** Longer than a sheet takes to leave. Past it, one that never said so no longer holds anyone up. */
const LEAVE_LIMIT_MS = 1_000;

const openSheets = new Map<object, () => void>();
let waiting: Array<() => void> = [];

function settle() {
  const done = waiting;
  waiting = [];
  for (const resolve of done) resolve();
}

/** `close` asks the sheet's owner to close it. The sheet counts as open until `sheetLeft`. */
export function sheetOpened(sheet: object, close: () => void): void {
  openSheets.set(sheet, close);
}

export function sheetLeft(sheet: object): void {
  if (openSheets.delete(sheet) && openSheets.size === 0) settle();
}

/**
 * Closes the sheets that are open, for a page that opens from outside them, such as from a
 * notification. The promise resolves once they are gone, as iOS drops a page pushed under a sheet
 * on its way out. Null when none is open: there is nothing to wait for.
 */
export function closeOpenSheets(): Promise<void> | null {
  if (openSheets.size === 0) return null;
  const gone = new Promise<void>((resolve) => {
    waiting.push(resolve);
    setTimeout(resolve, LEAVE_LIMIT_MS);
  });
  for (const close of openSheets.values()) close();
  return gone;
}
