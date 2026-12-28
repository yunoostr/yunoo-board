// @effect-diagnostics nodeBuiltinImport:off - Effect has no zlib with an output limit.
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";

const inflate = NodeUtil.promisify<NodeZlib.InputType, NodeZlib.ZlibOptions, Buffer>(
  NodeZlib.inflate,
);
const deflate = NodeUtil.promisify<NodeZlib.InputType, Buffer>(NodeZlib.deflate);

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PIXELS = 2048 * 2048;
const MAX_SIDE = 4096;
/** A longer picture is sent as it is: its thumbnail would be mostly out of a round frame. */
const MAX_RATIO = 4;
/** Colour profiles are a few kilobytes at most. */
const MAX_COLOR_BYTES = 16 * 1024;
/** The server answers others after this many samples: a few milliseconds of work. */
const SAMPLES_PER_TURN = 256 * 1024;
/** What a row costs besides its samples. */
const ROW_SAMPLES = 1024;
/** What says how to read the colours; the thumbnail keeps it. */
const COLOR_CHUNKS = new Set(["iCCP", "sRGB", "gAMA", "cHRM", "cICP"]);

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  out.set(data, 8);
  out.writeUInt32BE(NodeZlib.crc32(out.subarray(4, data.length + 8)), data.length + 8);
  return out;
}

const paeth = (left: number, up: number, corner: number) => {
  const toLeft = Math.abs(up - corner);
  const toUp = Math.abs(left - corner);
  const toCorner = Math.abs(left + up - 2 * corner);
  return toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
};

/** Lets the server answer others between two parts of a long job. */
function makeTurns() {
  let samples = 0;
  return async (rowSamples: number) => {
    samples += rowSamples + ROW_SAMPLES;
    if (samples < SAMPLES_PER_TURN) return;
    samples = 0;
    await NodeTimersPromises.setImmediate();
  };
}
type Turns = ReturnType<typeof makeTurns>;

/** Undoes each row's filter in place; false when a row names no known filter. */
async function unfilter(
  rows: Buffer,
  height: number,
  stride: number,
  channels: number,
  turns: Turns,
): Promise<boolean> {
  for (let y = 0; y < height; y += 1) {
    await turns(stride);
    const start = y * (stride + 1) + 1;
    const filter = rows[start - 1]!;
    if (filter > 4) return false;
    if (filter === 0) continue;
    for (let x = 0; x < stride; x += 1) {
      const at = start + x;
      const left = x >= channels ? rows[at - channels]! : 0;
      const up = y > 0 ? rows[at - stride - 1]! : 0;
      const corner = y > 0 && x >= channels ? rows[at - stride - 1 - channels]! : 0;
      const guess =
        filter === 1
          ? left
          : filter === 2
            ? up
            : filter === 3
              ? (left + up) >> 1
              : paeth(left, up, corner);
      rows[at] = rows[at]! + guess;
    }
  }
  return true;
}

/** Whether an eXIf chunk asks to turn or flip the picture. One that cannot be read counts as such. */
function isTurned(exif: Buffer): boolean {
  const little = exif.toString("latin1", 0, 2) === "II";
  const u16 = (at: number) => (little ? exif.readUInt16LE(at) : exif.readUInt16BE(at));
  try {
    const directory = little ? exif.readUInt32LE(4) : exif.readUInt32BE(4);
    const count = u16(directory);
    for (let entry = 0; entry < count; entry += 1) {
      const at = directory + 2 + entry * 12;
      if (u16(at) === 0x0112) return u16(at + 8) !== 1;
    }
    return false;
  } catch {
    return true;
  }
}

/** The source pixels each target pixel covers, and how much of each. */
function coverage(source: number, target: number) {
  const scale = source / target;
  return Array.from({ length: target }, (_, index) => {
    const from = index * scale;
    const to = Math.min(source, from + scale);
    const parts: Array<{ readonly at: number; readonly weight: number }> = [];
    for (let at = Math.floor(from); at < to; at += 1) {
      parts.push({ at, weight: (Math.min(at + 1, to) - Math.max(at, from)) / scale });
    }
    return parts;
  });
}

/**
 * A smaller PNG of a PNG, `edge` pixels on its shortest side: the one that fills a round frame. Null
 * when the picture already fits, or is of a kind this does not read (16 bits, a palette, greys,
 * interlaced, turned, very long, damaged): the caller then serves the original.
 */
export async function pngThumbnail(png: Buffer, edge: number): Promise<Buffer | null> {
  if (!png.subarray(0, 8).equals(SIGNATURE)) return null;
  let header: Buffer | undefined;
  const colors: Array<Buffer> = [];
  const data: Array<Buffer> = [];
  for (let at = 8; at + 12 <= png.length;) {
    const length = png.readUInt32BE(at);
    const end = at + 12 + length;
    if (end > png.length) return null;
    const type = png.toString("latin1", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") header = body;
    else if (type === "IDAT") data.push(body);
    else if (type === "tRNS" || (type === "eXIf" && isTurned(body))) return null;
    else if (COLOR_CHUNKS.has(type)) colors.push(png.subarray(at, end));
    at = end;
  }
  if (header?.length !== 13) return null;
  if (colors.reduce((total, color) => total + color.length, 0) > MAX_COLOR_BYTES) return null;
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const channels = header[9] === 2 ? 3 : header[9] === 6 ? 4 : 0;
  if (header[8] !== 8 || channels === 0 || header[12] !== 0) return null;
  const [short, long] = [Math.min(width, height), Math.max(width, height)];
  if (short < 1 || long > MAX_SIDE || long > short * MAX_RATIO) return null;
  if (short <= edge || width * height > MAX_PIXELS) return null;

  const stride = width * channels;
  const size = (stride + 1) * height;
  // The limit also stops a small file that inflates without end.
  const rows = await inflate(Buffer.concat(data), { maxOutputLength: size }).catch(() => null);
  if (rows?.length !== size) return null;
  const turns = makeTurns();
  if (!(await unfilter(rows, height, stride, channels, turns))) return null;

  const outWidth = Math.round((width * edge) / short);
  const outHeight = Math.round((height * edge) / short);
  const columns = coverage(width, outWidth);
  const lines = coverage(height, outHeight);
  const outStride = outWidth * channels;
  const pixels = Buffer.alloc(outStride * outHeight);
  for (let y = 0; y < outHeight; y += 1) {
    await turns(lines[y]!.length * stride);
    for (let x = 0; x < outWidth; x += 1) {
      let [red, green, blue, alpha] = [0, 0, 0, 0];
      for (const line of lines[y]!) {
        for (const column of columns[x]!) {
          const at = line.at * (stride + 1) + 1 + column.at * channels;
          // A see-through pixel's colour counts for as much as it shows.
          const weight = line.weight * column.weight * (channels === 4 ? rows[at + 3]! / 255 : 1);
          red += rows[at]! * weight;
          green += rows[at + 1]! * weight;
          blue += rows[at + 2]! * weight;
          alpha += weight;
        }
      }
      if (alpha === 0) continue;
      const out = y * outStride + x * channels;
      pixels[out] = Math.round(red / alpha);
      pixels[out + 1] = Math.round(green / alpha);
      pixels[out + 2] = Math.round(blue / alpha);
      if (channels === 4) pixels[out + 3] = Math.round(alpha * 255);
    }
  }

  const filtered = Buffer.alloc((outStride + 1) * outHeight);
  for (let y = 0; y < outHeight; y += 1) {
    filtered[y * (outStride + 1)] = 4;
    for (let x = 0; x < outStride; x += 1) {
      const at = y * outStride + x;
      const left = x >= channels ? pixels[at - channels]! : 0;
      const up = y > 0 ? pixels[at - outStride]! : 0;
      const corner = y > 0 && x >= channels ? pixels[at - outStride - channels]! : 0;
      filtered[y * (outStride + 1) + 1 + x] = pixels[at]! - paeth(left, up, corner);
    }
  }
  const outHeader = Buffer.from(header);
  outHeader.writeUInt32BE(outWidth, 0);
  outHeader.writeUInt32BE(outHeight, 4);
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", outHeader),
    ...colors,
    chunk("IDAT", await deflate(filtered)),
    chunk("IEND", new Uint8Array()),
  ]);
}
