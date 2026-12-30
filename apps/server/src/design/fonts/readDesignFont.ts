// @effect-diagnostics nodeBuiltinImport:off
/**
 * A font as a design keeps it: the file as it came in, with its license and all else it says. What
 * the bytes say decides whether it is one, what it is called and which weights it has. The browser
 * that draws with it checks the rest.
 */
import * as NodeZlib from "node:zlib";

import type { DesignAsset, DesignAssetProblem } from "@yunoo/contracts";
import * as Result from "effect/Result";

export interface DesignFontFile {
  readonly bytes: Uint8Array;
  readonly mimeType: "font/ttf" | "font/otf" | "font/woff" | "font/woff2";
  readonly font: NonNullable<DesignAsset["font"]>;
}

class Refused {
  readonly problem: DesignAssetProblem;
  constructor(problem: DesignAssetProblem) {
    this.problem = problem;
  }
}
const damaged = (): never => {
  throw new Refused("damaged");
};

/** What a small file may become once it is opened up. */
const MOST_OPENED = 64 * 1024 * 1024;
const LONGEST_NAME = 100;
const MAGIC = 0x5f0f3cf5;

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const partOf = (bytes: Uint8Array, at: number, length: number) =>
  at + length > bytes.length ? damaged() : bytes.subarray(at, at + length);
const lettersAt = (bytes: Uint8Array, at: number) => String.fromCharCode(...partOf(bytes, at, 4));

/** The tables of a font by name, each opened up only when it is read. */
type Tables = ReadonlyMap<string, () => Uint8Array>;

function plainTables(bytes: Uint8Array): Tables {
  const view = viewOf(bytes);
  const tables = new Map<string, () => Uint8Array>();
  for (let index = 0; index < view.getUint16(4); index++) {
    const at = 12 + index * 16;
    const table = partOf(bytes, view.getUint32(at + 8), view.getUint32(at + 12));
    tables.set(lettersAt(bytes, at), () => table);
  }
  return tables;
}

function woffTables(bytes: Uint8Array): Tables {
  const view = viewOf(bytes);
  if (view.getUint32(8) !== bytes.length) damaged();
  const tables = new Map<string, () => Uint8Array>();
  for (let index = 0; index < view.getUint16(12); index++) {
    const at = 44 + index * 20;
    const packed = partOf(bytes, view.getUint32(at + 4), view.getUint32(at + 8));
    const length = view.getUint32(at + 12);
    if (length > MOST_OPENED) throw new Refused("too-large");
    tables.set(lettersAt(bytes, at), () =>
      packed.length === length
        ? packed
        : NodeZlib.inflateSync(packed, { maxOutputLength: Math.max(1, length) }),
    );
  }
  return tables;
}

/** The names that WOFF2 gives by number (W3C WOFF2, 4.1). */
const WOFF2_TAGS =
  "cmap head hhea hmtx maxp name OS/2 post cvt_ fpgm glyf loca prep CFF_ VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG_ sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill"
    .split(" ")
    .map((tag) => tag.replace("_", " "));

function woff2Tables(bytes: Uint8Array): Tables {
  const view = viewOf(bytes);
  if (view.getUint32(8) !== bytes.length) damaged();
  let at = 48;
  /** Seven bits in each byte, the last one without the eighth. */
  const readLength = () => {
    let value = 0;
    for (let count = 0; count < 5; count++) {
      const byte = view.getUint8(at++);
      value = value * 128 + (byte & 127);
      if (byte < 128) return value;
    }
    return damaged();
  };
  const parts: Array<readonly [tag: string, length: number]> = [];
  let opened = 0;
  for (let index = 0; index < view.getUint16(12); index++) {
    const flags = view.getUint8(at++);
    let tag = WOFF2_TAGS[flags & 63];
    if (tag === undefined) {
      tag = lettersAt(bytes, at);
      at += 4;
    }
    let length = readLength();
    const isOutline = tag === "glyf" || tag === "loca";
    if (flags >> 6 !== (isOutline ? 3 : 0)) length = readLength();
    parts.push([tag, length]);
    opened += length;
  }
  if (opened > MOST_OPENED) throw new Refused("too-large");
  const all = NodeZlib.brotliDecompressSync(partOf(bytes, at, view.getUint32(20)), {
    maxOutputLength: Math.max(1, opened),
  });
  let from = 0;
  return new Map(
    parts.map(([tag, length]) => {
      const table = partOf(all, from, length);
      from += length;
      return [tag, () => table];
    }),
  );
}

/** What the file calls itself: the plain name of a family for one that holds many weights. */
function nameIn(table: Uint8Array, hasWeights: boolean): string {
  const view = viewOf(table);
  const start = view.getUint16(4);
  const said = new Map<number, { readonly rank: number; readonly text: string }>();
  for (let index = 0; index < view.getUint16(2); index++) {
    const at = 6 + index * 12;
    const platform = view.getUint16(at);
    const id = view.getUint16(at + 6);
    if (![1, 4, 16].includes(id) || ![0, 1, 3].includes(platform)) continue;
    const isEnglish = view.getUint16(at + 4) === (platform === 3 ? 0x409 : 0);
    const rank = (platform === 1 ? 0 : 2) + (isEnglish ? 1 : 0);
    if ((said.get(id)?.rank ?? -1) >= rank) continue;
    const bytes = partOf(table, start + view.getUint16(at + 10), view.getUint16(at + 8));
    const text = new TextDecoder(platform === 1 ? "macintosh" : "utf-16be")
      .decode(bytes)
      .replace(/[\p{C}\s]+/gu, " ")
      .trim();
    if (text !== "") said.set(id, { rank, text });
  }
  const family = said.get(16) ?? said.get(1);
  const name = hasWeights ? (family ?? said.get(4)) : (said.get(4) ?? family);
  return [...(name?.text ?? "")].slice(0, LONGEST_NAME).join("").trim();
}

const weight = (value: number) => Math.min(1000, Math.max(1, Math.round(value)));

/** From the thinnest to the thickest it can be, or null when it has one weight only. */
function weightsIn(fvar: Uint8Array) {
  const view = viewOf(fvar);
  for (let index = 0; index < view.getUint16(8); index++) {
    const at = view.getUint16(4) + index * view.getUint16(10);
    if (lettersAt(fvar, at) !== "wght") continue;
    const [lightest, heaviest] = [view.getInt32(at + 4) / 65_536, view.getInt32(at + 12) / 65_536];
    if (lightest < heaviest) return { lightest: weight(lightest), heaviest: weight(heaviest) };
  }
  return null;
}

const KINDS: Record<
  string,
  { readonly mimeType: DesignFontFile["mimeType"]; readonly tables: (bytes: Uint8Array) => Tables }
> = {
  "\0\x01\0\0": { mimeType: "font/ttf", tables: plainTables },
  true: { mimeType: "font/ttf", tables: plainTables },
  OTTO: { mimeType: "font/otf", tables: plainTables },
  wOFF: { mimeType: "font/woff", tables: woffTables },
  wOF2: { mimeType: "font/woff2", tables: woff2Tables },
};

function read(bytes: Uint8Array): DesignFontFile {
  const kind = bytes.length < 12 ? undefined : KINDS[lettersAt(bytes, 0)];
  if (kind === undefined) throw new Refused("unknown-type");
  // Several fonts in one file, which no browser reads.
  if (kind.mimeType.startsWith("font/woff") && lettersAt(bytes, 4) === "ttcf") {
    throw new Refused("unknown-type");
  }
  const tables = kind.tables(bytes);
  const table = (tag: string) => tables.get(tag)?.();
  const [head, os2, name, fvar] = [table("head"), table("OS/2"), table("name"), table("fvar")];
  const isWhole =
    head !== undefined &&
    viewOf(head).getUint32(12) === MAGIC &&
    ["cmap", "hhea", "hmtx", "maxp"].every((tag) => tables.has(tag)) &&
    ["glyf", "CFF ", "CFF2"].some((tag) => tables.has(tag));
  if (!isWhole) damaged();
  const range = fvar === undefined ? null : weightsIn(fvar);
  // Some old fonts count from 1 to 9.
  const said = os2 === undefined ? 400 : viewOf(os2).getUint16(4);
  const only = weight(said < 10 ? said * 100 : said);
  return {
    bytes,
    mimeType: kind.mimeType,
    font: {
      name: name === undefined ? "" : nameIn(name, range !== null),
      ...(range ?? { lightest: only, heaviest: only }),
    },
  };
}

export function readDesignFont(
  bytes: Uint8Array,
): Result.Result<DesignFontFile, DesignAssetProblem> {
  try {
    return Result.succeed(read(bytes));
  } catch (error) {
    // Any other failure is a number read past the end, or a part that does not open up.
    return Result.fail(error instanceof Refused ? error.problem : "damaged");
  }
}
