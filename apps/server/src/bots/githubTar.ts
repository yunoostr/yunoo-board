/**
 * Reads a tar archive held in memory: each entry's path, kind, mode and bytes. Nothing is written
 * and nothing is run. Long names come from pax (`x`) or GNU (`L`) records, as GitHub's tarballs
 * use them.
 */

export interface TarEntry {
  readonly path: string;
  readonly kind: "file" | "directory" | "link" | "other";
  readonly mode: number;
  readonly data: Uint8Array;
}

const BLOCK = 512;
const text = (bytes: Uint8Array) => {
  const end = bytes.indexOf(0);
  return new TextDecoder().decode(end === -1 ? bytes : bytes.subarray(0, end));
};
const octal = (bytes: Uint8Array) => Number.parseInt(text(bytes).trim() || "0", 8);

/** The `path` of a pax record set: lines of `<length> <key>=<value>\n`. */
const paxPath = (bytes: Uint8Array) => {
  const lines = new TextDecoder().decode(bytes).split("\n");
  for (const line of lines) {
    const record = line.slice(line.indexOf(" ") + 1);
    if (record.startsWith("path=")) return record.slice("path=".length);
  }
  return undefined;
};

/** Entries in order; a truncated or malformed archive ends the list where it stops making sense. */
export function readTar(archive: Uint8Array): ReadonlyArray<TarEntry> {
  const entries: Array<TarEntry> = [];
  let offset = 0;
  let longName: string | undefined;
  while (offset + BLOCK <= archive.length) {
    const header = archive.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const size = octal(header.subarray(124, 136));
    const type = String.fromCharCode(header[156] ?? 0);
    const dataStart = offset + BLOCK;
    const data = archive.subarray(dataStart, dataStart + size);
    if (!Number.isFinite(size) || size < 0 || dataStart + size > archive.length) break;
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;
    if (type === "x" || type === "L") {
      longName = type === "x" ? paxPath(data) : text(data);
      continue;
    }
    if (type === "g") continue;
    const prefix = text(header.subarray(345, 500));
    const name = text(header.subarray(0, 100));
    const path = longName ?? (prefix === "" ? name : `${prefix}/${name}`);
    longName = undefined;
    entries.push({
      path,
      kind:
        type === "0" || type === "\0" || type === "7"
          ? "file"
          : type === "5"
            ? "directory"
            : type === "1" || type === "2"
              ? "link"
              : "other",
      mode: octal(header.subarray(100, 108)),
      data,
    });
  }
  return entries;
}
