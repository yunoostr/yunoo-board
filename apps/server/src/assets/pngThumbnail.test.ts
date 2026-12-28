// @effect-diagnostics nodeBuiltinImport:off - builds the pictures the reader takes.
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeZlib from "node:zlib";

import { readImageDimensions } from "@yunoo/shared/imageDimensions";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("node:zlib", { spy: true });
vi.mock("node:timers/promises", { spy: true });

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
      const small = await pngThumbnail(png({ width: 16, height: 8, filter, at: gradient }), 4);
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

  it("counts the edge on the short side, the one that fills a round frame", async () => {
    const sizeOf = async (width: number, height: number) =>
      readImageDimensions((await pngThumbnail(png({ width, height }), 8))!);
    expect(await sizeOf(24, 16)).toEqual({ width: 12, height: 8 });
    expect(await sizeOf(16, 24)).toEqual({ width: 8, height: 12 });
  });

  it("shrinks a picture whose camera held it upright, and leaves a turned one alone", async () => {
    const exif = (orientation: number, little: boolean) => {
      const out = Buffer.alloc(26);
      out.write(little ? "II" : "MM", "latin1");
      const u16 = (value: number, at: number) =>
        little ? out.writeUInt16LE(value, at) : out.writeUInt16BE(value, at);
      const u32 = (value: number, at: number) =>
        little ? out.writeUInt32LE(value, at) : out.writeUInt32BE(value, at);
      u16(42, 2);
      u32(8, 4);
      u16(1, 8);
      u16(0x0112, 10);
      u16(3, 12);
      u32(1, 14);
      u16(orientation, 18);
      return out;
    };
    const small = (data: Buffer) =>
      pngThumbnail(png({ width: 16, height: 16, before: [chunk("eXIf", data)] }), 8);
    for (const little of [true, false]) {
      expect(await small(exif(1, little))).not.toBeNull();
      expect(await small(exif(6, little))).toBeNull();
    }
    expect(await small(exif(1, true).subarray(0, 12))).toBeNull();
  });

  it("keeps the colour profile, unless it is out of proportion", async () => {
    const profile = chunk("sRGB", Buffer.from([0]));
    const small = await pngThumbnail(png({ width: 16, height: 16, before: [profile] }), 8);
    expect(small!.includes(profile)).toBe(true);
    const large = chunk("iCCP", Buffer.alloc(10 * 1024));
    const twice = png({ width: 16, height: 16, before: [large, large] });
    expect(await pngThumbnail(twice, 8)).toBeNull();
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

  it("bounds each side of the picture", async () => {
    const LONG = 4_000_000;
    const sides = [
      [0, LONG],
      [LONG, 0],
      [0, 0],
      [0, 16],
      [16, 0],
      [1, LONG],
      [LONG, 1],
      [16, 4097],
      [4097, 16],
      [40, 400],
      [400, 40],
    ] as const;
    vi.mocked(NodeZlib.inflate).mockClear();
    for (const [width, height] of sides) {
      const picture = png({
        width: 16,
        height: 16,
        data: NodeZlib.deflateSync(Buffer.alloc((width * 3 + 1) * height)),
      });
      picture.writeUInt32BE(width, 16);
      picture.writeUInt32BE(height, 20);
      expect(await pngThumbnail(picture, 8), `${width} x ${height}`).toBeNull();
    }
    // Each is refused from its header alone.
    expect(NodeZlib.inflate).not.toHaveBeenCalled();
  });

  it("lets the server answer others while it shrinks a picture", async () => {
    for (const [width, height] of [
      [400, 1600],
      [1600, 400],
    ] as const) {
      const picture = png({
        width: 16,
        height: 16,
        data: NodeZlib.deflateSync(Buffer.alloc((width * 3 + 1) * height)),
      });
      picture.writeUInt32BE(width, 16);
      picture.writeUInt32BE(height, 20);
      vi.mocked(NodeTimersPromises.setImmediate).mockClear();
      const small = await pngThumbnail(picture, 192);
      expect(readImageDimensions(small!)).toEqual({
        width: (width * 192) / 400,
        height: (height * 192) / 400,
      });
      const turns = vi.mocked(NodeTimersPromises.setImmediate).mock.calls.length;
      // Two passes over the samples, 256 K at most between two turns.
      expect(turns).toBeGreaterThanOrEqual(Math.floor((2 * width * height * 3) / (256 * 1024)));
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
