// @effect-diagnostics nodeBuiltinImport:off
import * as NodeZlib from "node:zlib";

interface TestFont {
  readonly name?: string;
  readonly weight?: number;
  /** Makes it one with every weight between the two. */
  readonly range?: readonly [number, number];
  readonly without?: string;
}

const table = (length: number, write: (bytes: Buffer) => void) => {
  const bytes = Buffer.alloc(length);
  write(bytes);
  return bytes;
};
const names = (name: string, range: boolean) => {
  const texts = [
    [1, range ? name : "Family"],
    [4, range ? "Full name" : name],
  ] as const;
  const head = Buffer.alloc(6 + texts.length * 12);
  head.writeUInt16BE(texts.length, 2);
  head.writeUInt16BE(head.length, 4);
  const said: Array<Buffer> = [];
  let from = 0;
  for (const [index, [id, text]] of texts.entries()) {
    const bytes = Buffer.from(text, "utf16le").swap16();
    [3, 1, 0x409, id, bytes.length, from].forEach((value, field) =>
      head.writeUInt16BE(value, 6 + index * 12 + field * 2),
    );
    from += bytes.length;
    said.push(bytes);
  }
  return Buffer.concat([head, ...said]);
};

/** The tables a font needs, as far as they are read. Nothing could be written with it. */
const tablesOf = ({ name = "Tide Bold", weight = 700, range, without }: TestFont) =>
  Object.entries({
    cmap: Buffer.alloc(4),
    glyf: Buffer.alloc(4),
    head: table(54, (bytes) => bytes.writeUInt32BE(0x5f0f3cf5, 12)),
    hhea: Buffer.alloc(36),
    hmtx: Buffer.alloc(4),
    maxp: Buffer.alloc(6),
    name: names(name, range !== undefined),
    "OS/2": table(78, (bytes) => bytes.writeUInt16BE(weight, 4)),
    ...(range !== undefined && {
      fvar: table(36, (bytes) => {
        [1, 0, 16, 2, 1, 20].forEach((value, at) => bytes.writeUInt16BE(value, at * 2));
        bytes.write("wght", 16);
        bytes.writeInt32BE(range[0] * 65_536, 20);
        bytes.writeInt32BE(range[1] * 65_536, 28);
      }),
    }),
  }).filter(([tag]) => tag !== without);

const header = (length: number, kind: string, write: (bytes: Buffer) => void) =>
  table(length, (bytes) => {
    bytes.write(kind, "latin1");
    write(bytes);
  });

export const ttf = (font: TestFont = {}) => {
  const tables = tablesOf(font);
  let from = 12 + tables.length * 16;
  const directory = header(from, "\0\x01\0\0", (bytes) => {
    bytes.writeUInt16BE(tables.length, 4);
    for (const [index, [tag, data]] of tables.entries()) {
      bytes.write(tag, 12 + index * 16);
      bytes.writeUInt32BE(from, 20 + index * 16);
      bytes.writeUInt32BE(data.length, 24 + index * 16);
      from += data.length;
    }
  });
  return Buffer.concat([directory, ...tables.map(([, data]) => data)]);
};

export const woff = (font: TestFont = {}) => {
  const tables = tablesOf(font).map(([tag, data]) => {
    const packed = NodeZlib.deflateSync(data);
    // One that would not get smaller is put in as it is.
    return [tag, data.length, packed.length < data.length ? packed : data] as const;
  });
  let from = 44 + tables.length * 20;
  const size = tables.reduce((sum, [, , packed]) => sum + packed.length, from);
  const directory = header(from, "wOFF\0\x01\0\0", (bytes) => {
    bytes.writeUInt32BE(size, 8);
    bytes.writeUInt16BE(tables.length, 12);
    for (const [index, [tag, length, packed]] of tables.entries()) {
      const at = 44 + index * 20;
      bytes.write(tag, at);
      bytes.writeUInt32BE(from, at + 4);
      bytes.writeUInt32BE(packed.length, at + 8);
      bytes.writeUInt32BE(length, at + 12);
      from += packed.length;
    }
  });
  return Buffer.concat([directory, ...tables.map(([, , packed]) => packed)]);
};

/** `opened` is how large it says its tables are, when that is not the truth. */
export const woff2 = (font: TestFont = {}, opened?: number) => {
  const tables = tablesOf(font);
  // Each named in full (63), and not written another way (3 for the outlines).
  const directory = Buffer.concat(
    tables.map(([tag, data]) => {
      const length = opened ?? data.length;
      return Buffer.concat([
        Buffer.from([63 + (tag === "glyf" ? 192 : 0)]),
        Buffer.from(tag),
        Buffer.from([28, 21, 14, 7, 0].map((by) => ((length >>> by) & 127) | (by > 0 ? 128 : 0)))
          // A length never starts with nothing.
          .filter((byte, at, all) => byte !== 128 || all.subarray(0, at).some((one) => one > 128)),
      ]);
    }),
  );
  const packed = NodeZlib.brotliCompressSync(Buffer.concat(tables.map(([, data]) => data)));
  const head = header(48, "wOF2\0\x01\0\0", (bytes) => {
    bytes.writeUInt32BE(48 + directory.length + packed.length, 8);
    bytes.writeUInt16BE(tables.length, 12);
    bytes.writeUInt32BE(packed.length, 20);
  });
  return Buffer.concat([head, directory, packed]);
};
