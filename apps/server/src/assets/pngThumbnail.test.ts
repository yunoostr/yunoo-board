// @effect-diagnostics nodeBuiltinImport:off - builds the pictures the reader takes.
import * as NodeZlib from "node:zlib";

import { readImageDimensions } from "@yunoo/shared/imageDimensions";
import { describe, expect, it } from "vite-plus/test";

import { pngThumbnail } from "./pngThumbnail.ts";

const chunk = (type: string, data: Uint8Array) => {
  const named = Buffer.concat([Buffer.from(type), data]);
  const [length, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  crc.writeUInt32BE(NodeZlib.crc32(named));
  return Buffer.concat([length, named, crc]);
};

interface Shape {
  readonly width: number;
  readonly height: number;
  readonly depth?: number;
  readonly colorType?: number;
  readonly interlace?: number;
  readonly filter?: number;
  /** One pixel's bytes. */
  readonly at?: (x: number, y: number) => ReadonlyArray<number>;
  readonly before?: ReadonlyArray<Buffer>;
  readonly data?: Buffer;
}

/** Filters rows as an encoder would, so the reader has each filter to undo. */
function png(shape: Shape): Buffer {
  const { width, height, filter = 0, at = () => [200, 100, 50] } = shape;
  const pixels = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => at(x, y)).flat(),
  );
  const channels = pixels[0]!.length / width;
  const rows = pixels.map((row, y) => {
    const line = row.map((value, x) => {
      const left = row[x - channels] ?? 0;
      const up = pixels[y - 1]?.[x] ?? 0;
      const corner = pixels[y - 1]?.[x - channels] ?? 0;
      const guess = left + up - corner;
      const near = [left, up, corner].reduce((best, next) =>
        Math.abs(guess - next) < Math.abs(guess - best) ? next : best,
      );
      return value - [0, left, up, (left + up) >> 1, near][filter]!;
    });
    return Buffer.from([filter, ...line]);
  });
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([shape.depth ?? 8, shape.colorType ?? (channels === 4 ? 6 : 2), 0, 0], 8);
  header[12] = shape.interlace ?? 0;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    ...(shape.before ?? []),
    chunk("IDAT", shape.data ?? NodeZlib.deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Reads a thumbnail back: its rows are all written with the Paeth filter. */
function pixelsOf(bytes: Buffer, channels: number) {
  const size = readImageDimensions(bytes)!;
  const data: Array<Buffer> = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    if (bytes.toString("latin1", at + 4, at + 8) === "IDAT") {
      data.push(bytes.subarray(at + 8, at + 8 + length));
    }
    at += length + 12;
  }
  const rows = NodeZlib.inflateSync(Buffer.concat(data));
  const stride = size.width * channels;
  const out: Array<Array<number>> = [];
  for (let y = 0; y < size.height; y += 1) {
    const line: Array<number> = [];
    for (let x = 0; x < stride; x += 1) {
      const [left, up, corner] = [
        line[x - channels] ?? 0,
        out[y - 1]?.[x] ?? 0,
        out[y - 1]?.[x - channels] ?? 0,
      ];
      const guess = left + up - corner;
      const near = [left, up, corner].reduce((best, next) =>
        Math.abs(guess - next) < Math.abs(guess - best) ? next : best,
      );
      line.push((rows[y * (stride + 1) + 1 + x]! + near) & 255);
    }
    out.push(line);
  }
  return out;
}

const gradient = (x: number, y: number) => [x * 3, y * 3, (x + y) & 255];

describe("pngThumbnail", () => {
  it("averages the pixels, whichever filter the picture was written with", async () => {
    const expected = Array.from({ length: 4 }, (_, y) =>
      Array.from({ length: 8 }, (_, x) => [x * 6 + 1.5, y * 6 + 1.5, x * 2 + y * 2 + 1]).flat(),
    );
    for (const filter of [0, 1, 2, 3, 4]) {
      const small = await pngThumbnail(png({ width: 16, height: 8, filter, at: gradient }), 8);
      expect(readImageDimensions(small!)).toEqual({ width: 8, height: 4 });
      const seen = pixelsOf(small!, 3).flat();
      expected.flat().forEach((value, index) => {
        expect(Math.abs(seen[index]! - value)).toBeLessThanOrEqual(0.5);
      });
    }
  });

  it("does not let a see-through pixel's colour bleed into the edge", async () => {
    const at = (x: number) => (x % 2 === 0 ? [250, 10, 10, 255] : [0, 0, 0, 0]);
    const small = await pngThumbnail(png({ width: 16, height: 16, at }), 8);
    expect(pixelsOf(small!, 4)[0]!.slice(0, 4)).toEqual([250, 10, 10, 128]);
  });

  it("keeps the colour profile", async () => {
    const profile = chunk("sRGB", Buffer.from([0]));
    const small = await pngThumbnail(png({ width: 16, height: 16, before: [profile] }), 8);
    expect(small!.includes(profile)).toBe(true);
  });

  it("gives up, without failing, on what it cannot read exactly", async () => {
    const good = png({ width: 16, height: 16 });
    const raw = (length: number) => NodeZlib.deflateSync(Buffer.alloc(length));
    const cases: Record<string, Buffer> = {
      empty: Buffer.alloc(0),
      "not a PNG": Buffer.from("<script>alert(1)</script>"),
      "already small": png({ width: 8, height: 8 }),
      palette: png({ width: 16, height: 16, colorType: 3 }),
      grey: png({ width: 16, height: 16, colorType: 0 }),
      "16 bits": png({ width: 16, height: 16, depth: 16 }),
      interlaced: png({ width: 16, height: 16, interlace: 1 }),
      "a see-through colour": png({
        width: 16,
        height: 16,
        before: [chunk("tRNS", Buffer.alloc(6))],
      }),
      "no pixels": png({ width: 16, height: 16, data: raw(0) }),
      "too few pixels": png({ width: 16, height: 16, data: raw(100) }),
      "damaged pixels": png({ width: 16, height: 16, data: Buffer.from("not deflate") }),
      "an unknown filter": png({
        width: 16,
        height: 16,
        data: NodeZlib.deflateSync(Buffer.alloc(16 * 49, 9)),
      }),
      "a chunk longer than the file": Buffer.concat([
        good.subarray(0, 33),
        Buffer.from([0xff, 0xff, 0xff, 0xff]),
        good.subarray(37),
      ]),
    };
    for (const [name, bytes] of Object.entries(cases)) {
      expect(await pngThumbnail(bytes, 8), name).toBeNull();
    }
    for (let length = 0; length < good.length - 12; length += 1) {
      expect(await pngThumbnail(good.subarray(0, length), 8), `cut at ${length}`).toBeNull();
    }
  });

  it("refuses a huge picture before inflating it, and stops one that inflates past its size", async () => {
    const huge = png({ width: 16, height: 16 });
    huge.writeUInt32BE(0x7fffffff, 16);
    huge.writeUInt32BE(0x7fffffff, 20);
    const bomb = png({
      width: 16,
      height: 16,
      data: NodeZlib.deflateSync(Buffer.alloc(64 * 1024 * 1024)),
    });
    const before = process.memoryUsage().arrayBuffers;
    expect(await pngThumbnail(huge, 8)).toBeNull();
    expect(await pngThumbnail(bomb, 8)).toBeNull();
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(8 * 1024 * 1024);
  });
});
