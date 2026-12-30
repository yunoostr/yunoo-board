/**
 * An image as a design keeps it. What the bytes say decides its type and its size, read from the
 * headers alone: nothing is decoded here. The kept file is written again from the parts that draw
 * the picture. All else is left out: where and when a photo was taken, comments, other pictures.
 *
 * The browser runs it to say at once what is wrong, and the server again, which decides.
 */
import { DESIGN_IMAGE_LIMITS, type DesignAssetProblem } from "@yunoo/contracts";
import * as Result from "effect/Result";

export interface DesignImage {
  readonly bytes: Uint8Array;
  readonly mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  /** As it is seen, turned the way the photo asks for. */
  readonly width: number;
  readonly height: number;
  /** It had several pictures, and only the first is kept. */
  readonly wasAnimated: boolean;
  /** The file says how to turn it, which not every app reads. */
  readonly isTurned: boolean;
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

const join = (parts: ReadonlyArray<Uint8Array>) => {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
};
const lettersAt = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

/** Far more than an image has. Each costs time, and a file made for that could hold millions. */
const MAX_PARTS = 50_000;

/** Reads numbers out of a file, and refuses it where it ends too early. */
class Reader {
  readonly bytes: Uint8Array;
  private parts = 0;
  private readonly view: DataView;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  private has(at: number, length: number) {
    if (at < 0 || at + length > this.bytes.length) damaged();
  }
  u8(at: number) {
    this.has(at, 1);
    return this.bytes[at]!;
  }
  u16(at: number, little = false) {
    this.has(at, 2);
    return this.view.getUint16(at, little);
  }
  u24(at: number) {
    return this.u16(at, true) + this.u8(at + 2) * 65_536;
  }
  u32(at: number, little = false) {
    this.has(at, 4);
    return this.view.getUint32(at, little);
  }
  /** To call at each part of the file. */
  countPart() {
    if (++this.parts > MAX_PARTS) damaged();
  }
  part(from: number, to: number) {
    this.has(from, Math.max(0, to - from));
    return this.bytes.subarray(from, to);
  }
  letters(at: number, length: number) {
    this.has(at, length);
    return lettersAt(this.bytes, at, length);
  }
}

function checkSize(width: number, height: number) {
  if (width === 0 || height === 0) damaged();
  const { pixels, side } = DESIGN_IMAGE_LIMITS;
  if (width * height > pixels || width > side || height > side) {
    throw new Refused("too-many-pixels");
  }
}

/** What draws a PNG. Without the parts of an animation, its own picture is left. */
const PNG_PARTS = new Set(
  "IHDR PLTE IDAT IEND tRNS cHRM gAMA iCCP sRGB cICP sBIT bKGD pHYs".split(" "),
);
function readPng(bytes: Uint8Array): DesignImage {
  const reader = new Reader(bytes);
  const kept = [reader.part(0, 8)];
  let [width, height, wasAnimated, hasPicture] = [0, 0, false, false];
  for (let at = 8, type = ""; type !== "IEND";) {
    reader.countPart();
    const length = reader.u32(at);
    type = reader.letters(at + 4, 4);
    const end = at + 12 + length;
    const part = reader.part(at, end);
    if ((at === 8) !== (type === "IHDR")) damaged();
    if (type === "IHDR") {
      if (length !== 13) damaged();
      [width, height] = [reader.u32(at + 8), reader.u32(at + 12)];
      checkSize(width, height);
    }
    hasPicture ||= type === "IDAT";
    wasAnimated ||= type === "acTL";
    if (PNG_PARTS.has(type)) kept.push(part);
    at = end;
  }
  if (!hasPicture) damaged();
  return {
    bytes: join(kept),
    mimeType: "image/png",
    width,
    height,
    wasAnimated,
    isTurned: false,
  };
}

/** How a photo is to be turned: 1 to 8, and 1 for one that does not say. */
function orientationIn(exif: Uint8Array): number {
  try {
    const reader = new Reader(exif);
    const little = reader.letters(0, 2) === "II";
    const directory = reader.u32(4, little);
    const count = reader.u16(directory, little);
    for (let entry = 0; entry < count; entry++) {
      const at = directory + 2 + entry * 12;
      if (reader.u16(at, little) !== 0x0112) continue;
      const value = reader.u16(at + 8, little);
      return value >= 1 && value <= 8 ? value : 1;
    }
    return 1;
  } catch {
    return 1;
  }
}
/** The one thing kept of what a camera writes. */
const turnedBy = (orientation: number) => {
  const head = [0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0];
  const directory = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1];
  const entry = [0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  return Uint8Array.from([...head, ...directory, ...entry]);
};

/** Its version and its density, without the small picture that may follow: 0 by 0 of it. */
const jfif = (inside: Uint8Array) =>
  Uint8Array.of(0xff, 0xe0, 0, 16, ...inside.subarray(0, 12), 0, 0);

function readJpeg(bytes: Uint8Array): DesignImage {
  const reader = new Reader(bytes);
  const kept: Array<Uint8Array> = [];
  let [width, height, orientation, hasStart, hasPicture] = [0, 0, 1, false, false];
  for (let at = 2; ;) {
    if (reader.u8(at) !== 0xff) damaged();
    const marker = reader.u8(at + 1);
    // Any number of these may come before a marker.
    if (marker === 0xff) {
      at++;
      continue;
    }
    // What comes after the end is another picture, or something that is none.
    if (marker === 0xd9) break;
    reader.countPart();
    const length = reader.u16(at + 2);
    if (length < 2 || marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd8)) damaged();
    const end = at + 2 + length;
    const part = reader.part(at, end);
    const inside = part.subarray(4);
    const startsWith = (text: string) => lettersAt(inside, 0, text.length) === text;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      // The three kinds that browsers draw. A second size would leave in doubt which one counts.
      if (marker > 0xc2 || width > 0) damaged();
      [height, width] = [reader.u16(at + 5), reader.u16(at + 7)];
      checkSize(width, height);
      kept.push(part);
    } else if (marker === 0xe0) {
      if (startsWith("JFIF\0") && inside.length >= 12 && !hasStart) {
        hasStart = true;
        kept.push(jfif(inside));
      }
    } else if (marker === 0xe1) {
      if (startsWith("Exif\0\0") && orientation === 1) {
        orientation = orientationIn(inside.subarray(6));
      }
    } else if (marker === 0xe2) {
      if (startsWith("ICC_PROFILE\0")) kept.push(part);
    } else if (marker === 0xee) {
      if (startsWith("Adobe") && inside.length >= 12) {
        kept.push(Uint8Array.of(0xff, 0xee, 0, 14, ...inside.subarray(0, 12)));
      }
    } else if (marker === 0xda) {
      if (width === 0) damaged();
      hasPicture = true;
      // The picture itself, up to a marker that is not part of it.
      let next = bytes.indexOf(0xff, end);
      while (next !== -1) {
        const after = bytes[next + 1];
        if (after !== 0 && !(after !== undefined && after >= 0xd0 && after <= 0xd7)) break;
        next = bytes.indexOf(0xff, next + 2);
      }
      if (next === -1) return damaged();
      kept.push(reader.part(at, next));
      at = next;
      continue;
    } else if (marker < 0xe0 && marker !== 0xdc) kept.push(part);
    at = end;
  }
  if (!hasPicture) damaged();
  const isTurned = orientation !== 1;
  const isOnItsSide = orientation >= 5;
  // Right after JFIF, which goes first where there is one.
  const [first, ...others] = kept;
  const isFirst = first![1] === 0xe0;
  return {
    bytes: join([
      reader.part(0, 2),
      ...(isFirst ? [first!] : []),
      ...(isTurned ? [turnedBy(orientation)] : []),
      ...(isFirst ? others : kept),
      Uint8Array.of(0xff, 0xd9),
    ]),
    mimeType: "image/jpeg",
    width: isOnItsSide ? height : width,
    height: isOnItsSide ? width : height,
    wasAnimated: false,
    isTurned,
  };
}

function readGif(bytes: Uint8Array): DesignImage {
  const reader = new Reader(bytes);
  const colorsAfter = (flags: number) => ((flags & 0x80) === 0 ? 0 : 3 * 2 ** ((flags & 7) + 1));
  /** Past blocks that each say how long they are, up to an empty one. */
  const pastBlocks = (from: number) => {
    let at = from;
    while (reader.u8(at) !== 0) at += reader.u8(at) + 1;
    return at + 1;
  };
  const start = 13 + colorsAfter(reader.u8(10));
  let control = reader.part(start, start);
  let picture: Uint8Array | null = null;
  let [width, height] = [reader.u16(6, true), reader.u16(8, true)];
  checkSize(Math.max(1, width), Math.max(1, height));
  let wasAnimated = false;
  for (let at = start; ;) {
    const kind = reader.u8(at);
    if (kind === 0x3b) break;
    reader.countPart();
    if (kind === 0x21) {
      const end = pastBlocks(at + 2);
      // How the next picture is drawn: its clear color.
      if (reader.u8(at + 1) === 0xf9 && picture === null) control = reader.part(at, end);
      at = end;
    } else if (kind === 0x2c) {
      if (picture !== null) {
        wasAnimated = true;
        break;
      }
      const side = (offset: number) => reader.u16(at + offset, true);
      const [across, down] = [side(5), side(7)];
      if (across === 0 || down === 0) damaged();
      // A picture may go past the size the file starts with.
      [width, height] = [Math.max(width, side(1) + across), Math.max(height, side(3) + down)];
      checkSize(width, height);
      const end = pastBlocks(at + 10 + colorsAfter(reader.u8(at + 9)) + 1);
      picture = reader.part(at, end);
      at = end;
    } else damaged();
  }
  if (picture === null) return damaged();
  const head = Uint8Array.from(reader.part(0, start));
  const sizes = new DataView(head.buffer);
  sizes.setUint16(6, width, true);
  sizes.setUint16(8, height, true);
  return {
    bytes: join([head, control, picture, Uint8Array.of(0x3b)]),
    mimeType: "image/gif",
    width,
    height,
    wasAnimated,
    isTurned: false,
  };
}

function webpPart(name: string, data: Uint8Array): Uint8Array {
  const part = new Uint8Array(8 + data.length + (data.length % 2));
  part.set([...name].map((letter) => letter.charCodeAt(0)));
  new DataView(part.buffer).setUint32(4, data.length, true);
  part.set(data, 8);
  return part;
}
function readWebp(bytes: Uint8Array): DesignImage {
  const reader = new Reader(bytes);
  const partsIn = (from: number, to: number) => {
    const parts = new Map<string, Uint8Array>();
    for (let at = from; at + 8 <= to;) {
      reader.countPart();
      const length = reader.u32(at + 4, true);
      const end = at + 8 + length;
      if (end > to) damaged();
      const name = reader.letters(at, 4);
      if (!parts.has(name)) parts.set(name, reader.part(at + 8, end));
      at = end + (length % 2);
    }
    return parts;
  };
  const all = partsIn(12, bytes.length);
  // The first picture of an animation, on its own. It starts with its place and its time.
  const frame = all.get("ANMF");
  const parts =
    frame === undefined
      ? all
      : partsIn(
          frame.byteOffset - bytes.byteOffset + 16,
          frame.byteOffset - bytes.byteOffset + frame.length,
        );
  const lossy = parts.get("VP8 ");
  const lossless = parts.get("VP8L");
  const data = lossy ?? lossless;
  if (data === undefined) return damaged();
  const picture = new Reader(data);
  let [width, height, isClear] = [0, 0, false];
  if (lossy !== undefined) {
    // It starts with a whole picture, which these three bytes announce.
    if ((picture.u8(0) & 1) !== 0 || picture.u24(3) !== 0x2a019d) damaged();
    [width, height] = [picture.u16(6, true) & 0x3fff, picture.u16(8, true) & 0x3fff];
  } else {
    if (picture.u8(0) !== 0x2f) damaged();
    const sizes = picture.u32(1, true);
    [width, height] = [(sizes & 0x3fff) + 1, ((sizes >>> 14) & 0x3fff) + 1];
    isClear = ((sizes >>> 28) & 1) === 1;
  }
  checkSize(width, height);
  const colors = all.get("ICCP");
  const clear = lossy === undefined ? undefined : parts.get("ALPH");
  const kept = [webpPart(lossy === undefined ? "VP8L" : "VP8 ", data)];
  if (clear !== undefined) kept.unshift(webpPart("ALPH", clear));
  if (colors !== undefined) kept.unshift(webpPart("ICCP", colors));
  if (colors !== undefined || clear !== undefined) {
    const head = new Uint8Array(10);
    head[0] = (colors === undefined ? 0 : 0x20) | (clear !== undefined || isClear ? 0x10 : 0);
    const sizes = new DataView(head.buffer);
    sizes.setUint32(4, width - 1, true);
    sizes.setUint16(7, (height - 1) & 0xffff, true);
    kept.unshift(webpPart("VP8X", head));
  }
  const body = join(kept);
  const start = Uint8Array.from("RIFF    WEBP", (letter) => letter.charCodeAt(0));
  new DataView(start.buffer).setUint32(4, body.length + 4, true);
  return {
    bytes: join([start, body]),
    mimeType: "image/webp",
    width,
    height,
    wasAnimated: frame !== undefined,
    isTurned: false,
  };
}

const PNG_START = "\u0089PNG\r\n\u001A\n";
function readerOf(bytes: Uint8Array) {
  if (lettersAt(bytes, 0, 8) === PNG_START) return readPng;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return readJpeg;
  if (/^GIF8[79]a$/.test(lettersAt(bytes, 0, 6))) return readGif;
  return lettersAt(bytes, 0, 4) === "RIFF" && lettersAt(bytes, 8, 4) === "WEBP" ? readWebp : null;
}

export function readDesignImage(bytes: Uint8Array): Result.Result<DesignImage, DesignAssetProblem> {
  if (bytes.length > DESIGN_IMAGE_LIMITS.bytes) return Result.fail("too-large");
  const read = readerOf(bytes);
  if (read === null) return Result.fail("unknown-type");
  try {
    return Result.succeed(read(bytes));
  } catch (error) {
    if (error instanceof Refused) return Result.fail(error.problem);
    throw error;
  }
}
