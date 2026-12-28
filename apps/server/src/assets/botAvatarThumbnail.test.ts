// @effect-diagnostics nodeBuiltinImport:off - builds the pictures and opens them as the server does.
import * as NodeZlib from "node:zlib";

import { expect, it } from "vite-plus/test";

import { botAvatarThumbnail } from "./botAvatarThumbnail.ts";
import type { OpenMediaFile } from "./MediaFile.ts";

/** Noise, which a thumbnail cannot make small: about half a megabyte each. */
function heavyPicture(seed: number): OpenMediaFile {
  const [width, height] = [776, 194];
  const chunk = (type: string, data: Uint8Array) => {
    const named = Buffer.concat([Buffer.from(type), data]);
    const [length, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    crc.writeUInt32BE(NodeZlib.crc32(named));
    return Buffer.concat([length, named, crc]);
  };
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0]);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  const rows = Buffer.alloc((width * 4 + 1) * height);
  let state = seed + 1;
  for (let at = 0; at < rows.length; at += 1) {
    state = (state * 1_103_515_245 + 12_345) & 0x7fffffff;
    rows[at] = at % (width * 4 + 1) === 0 ? 0 : state >> 16;
  }
  const png = Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", NodeZlib.deflateSync(rows, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return {
    info: { dev: 1n, ino: BigInt(seed), size: BigInt(png.length), mtimeNs: 1n, ctimeNs: 1n },
    handle: {
      read: async (into: Buffer) => ({ bytesRead: png.copy(into), buffer: into }),
    },
  } as never;
}

it("keeps the latest pictures up to a number of bytes, and makes an older one again", async () => {
  const pictures = Array.from({ length: 24 }, (_, seed) => heavyPicture(seed));
  const made: Array<Buffer> = [];
  for (const picture of pictures) made.push((await botAvatarThumbnail(picture))!);
  let kept = 0;
  // Newest first: asking for one that was dropped makes it again, which drops others.
  for (let index = made.length - 1; index >= 0; index -= 1) {
    if ((await botAvatarThumbnail(pictures[index]!)) !== made[index]) break;
    kept += made[index]!.length;
  }
  expect(kept).toBeGreaterThan(4 * 1024 * 1024);
  expect(kept).toBeLessThanOrEqual(8 * 1024 * 1024);
});
