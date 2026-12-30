/**
 * The imported fonts this window has read. One is known by what it holds, so all designs share it. It
 * is given to the page as bytes: an address would expire, and the desktop app refuses fonts from one.
 */
import type { ImportedFont } from "./designFonts";

export interface FontBytes {
  readonly bytes: ArrayBuffer;
  readonly mimeType: string;
}
type Held =
  | { readonly state: "reading"; readonly done: Promise<void> }
  | ({ readonly state: "ready"; readonly font: ImportedFont } & FontBytes)
  /** The server does not have it any more, or the browser cannot draw with it. */
  | { readonly state: "missing" }
  /** It may come the next time. */
  | { readonly state: "unread" };

const held = new Map<string, Held>();
const listeners = new Set<() => void>();
const set = (asset: string, next: Held) => {
  held.set(asset, next);
  for (const listener of listeners) listener();
};
/** Hears of each one that comes in, or cannot. */
export const onImportedFont = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const importedState = (asset: string) => held.get(asset)?.state;
export const importedByFace = (face: string) => {
  for (const one of held.values()) if (one.state === "ready" && one.font.face === face) return one;
  return undefined;
};

const faceOf = ({ face, lightest, heaviest }: ImportedFont, bytes: ArrayBuffer) =>
  new FontFace(face, bytes, {
    weight: lightest === heaviest ? `${lightest}` : `${lightest} ${heaviest}`,
  });

/** Gives a font to the page. Fails when the browser cannot draw with it. */
export async function keepImportedFont(font: ImportedFont, file: FontBytes): Promise<void> {
  if (importedState(font.asset) === "ready") return;
  const face = await faceOf(font, file.bytes).load();
  document.fonts.add(face);
  set(font.asset, { state: "ready", font, ...file });
}

/** Whether the browser can draw with a file, before anything is sent. */
export const isFont = (bytes: ArrayBuffer): Promise<boolean> =>
  new FontFace("design-font", bytes).load().then(
    () => true,
    () => false,
  );

/** `download` gives null when there is no such file, and fails when that is not known. */
export async function readImportedFont(
  font: ImportedFont,
  download: () => Promise<FontBytes | null>,
): Promise<void> {
  const known = held.get(font.asset);
  if (known !== undefined && known.state !== "unread") {
    return known.state === "reading" ? known.done : undefined;
  }
  const read = async () => {
    const file = await download().catch(() => undefined);
    if (file === undefined) return set(font.asset, { state: "unread" });
    if (file === null) return set(font.asset, { state: "missing" });
    await keepImportedFont(font, file).catch(() => set(font.asset, { state: "missing" }));
  };
  const done = read();
  held.set(font.asset, { state: "reading", done });
  return done;
}
/** Once none is on its way any more. */
export const importedFontsSettled = () =>
  Promise.all([...held.values()].map((one) => (one.state === "reading" ? one.done : undefined)));
