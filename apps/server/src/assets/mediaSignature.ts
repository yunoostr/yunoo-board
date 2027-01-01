/** Enough for an SVG that opens with a licence comment; every binary format needs far less. */
export const MEDIA_HEAD_BYTES = 16 * 1024;

const ascii = (head: Uint8Array, start: number, text: string) =>
  head.length >= start + text.length &&
  [...text].every((char, index) => head[start + index] === char.charCodeAt(0));

const bytes = (head: Uint8Array, start: number, ...expected: ReadonlyArray<number>) =>
  head.length >= start + expected.length &&
  expected.every((byte, index) => head[start + index] === byte);

const isImage = (head: Uint8Array) =>
  bytes(head, 0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) || // PNG
  bytes(head, 0, 0xff, 0xd8, 0xff) || // JPEG
  ascii(head, 0, "GIF87a") ||
  ascii(head, 0, "GIF89a") ||
  (ascii(head, 0, "RIFF") && ascii(head, 8, "WEBP")) ||
  (ascii(head, 0, "BM") && bytes(head, 6, 0, 0, 0, 0)) ||
  bytes(head, 0, 0, 0, 1, 0) || // ICO
  bytes(head, 0, 0, 0, 2, 0) || // CUR
  bytes(head, 0, 0x49, 0x49, 0x2a, 0) || // TIFF, both byte orders
  bytes(head, 0, 0x4d, 0x4d, 0, 0x2a) ||
  bytes(head, 0, 0xff, 0x0a) || // JPEG XL, bare then boxed
  (bytes(head, 0, 0, 0, 0, 0x0c) && (ascii(head, 4, "JXL ") || ascii(head, 4, "jP  "))) ||
  (ascii(head, 0, "8BPS") && bytes(head, 4, 0));

/** MP4, QuickTime, M4A, AVIF and HEIC: a box length, which text never holds, then its name. */
const isIsoMedia = (head: Uint8Array) =>
  head.subarray(0, 4).includes(0) &&
  ["ftyp", "moov", "mdat", "wide", "free", "skip", "pnot"].some((box) => ascii(head, 4, box));

/** Packets of 188 bytes, each opening with the letter `G`, so the zeros of a header count too. */
const isTransportStream = (head: Uint8Array) =>
  [0, 4].some((start) => {
    const packet = 188 + start;
    return [0, 1, 2].every((index) => head[start + index * packet] === 0x47);
  }) && head.subarray(0, 376).includes(0);

/** An MPEG audio frame with no tag before it. The reserved values rule out a UTF-16 text's mark. */
const isMpegAudio = (head: Uint8Array) => {
  const [sync, version, rates] = head;
  if (sync !== 0xff || version === undefined || rates === undefined) return false;
  if ((version & 0xf6) === 0xf0) return true; // AAC in ADTS
  return (
    (version & 0xe0) === 0xe0 &&
    version !== 0xfe &&
    (version & 0x18) !== 0x08 &&
    (version & 0x06) !== 0 &&
    rates >> 4 !== 0x0f &&
    (rates & 0x0c) !== 0x0c
  );
};

const isVideoOrAudio = (head: Uint8Array) =>
  isIsoMedia(head) ||
  bytes(head, 0, 0x1a, 0x45, 0xdf, 0xa3) || // WebM and Matroska
  (ascii(head, 0, "RIFF") && (ascii(head, 8, "AVI ") || ascii(head, 8, "WAVE"))) ||
  (ascii(head, 0, "OggS") && bytes(head, 4, 0)) ||
  (ascii(head, 0, "fLaC") && head.subarray(4, 8).includes(0)) ||
  (ascii(head, 0, "FORM") && (ascii(head, 8, "AIFF") || ascii(head, 8, "AIFC"))) ||
  (ascii(head, 0, "ID3") && (head[3] ?? 0xff) < 9) ||
  (ascii(head, 0, "MThd") && bytes(head, 4, 0)) ||
  (ascii(head, 0, "FLV") && bytes(head, 3, 1)) ||
  bytes(head, 0, 0x30, 0x26, 0xb2, 0x75) || // WMV and WMA
  bytes(head, 0, 0, 0, 1, 0xba) || // MPEG program and elementary streams
  bytes(head, 0, 0, 0, 1, 0xb3) ||
  isMpegAudio(head) ||
  isTransportStream(head);

/** Whether a file opens as an image, a video or a sound does, whatever its name or type says. */
export const opensAsBinaryMedia = (head: Uint8Array): boolean =>
  isImage(head) || isVideoOrAudio(head);

/** Whether the root of a document is `<svg>`, past what XML lets come before it. */
export const opensAsSvg = (head: Uint8Array): boolean => {
  // `TextDecoder` drops a byte order mark.
  const text = new TextDecoder().decode(head);
  let at = 0;
  for (;;) {
    while (/\s/u.test(text.charAt(at))) at += 1;
    const skipPast = (end: string, from = at) => {
      const found = text.indexOf(end, from);
      return found === -1 ? text.length : found + end.length;
    };
    if (text.startsWith("<?", at)) at = skipPast("?>");
    else if (text.startsWith("<!--", at)) at = skipPast("-->");
    else if (/^<!doctype/iu.test(text.slice(at, at + 9))) {
      const close = skipPast(">");
      const subset = text.indexOf("[", at);
      // Illustrator declares its entities inside the doctype, each with a `>` of its own.
      at = subset === -1 || subset > close ? close : skipPast(">", skipPast("]", subset));
    } else return /^<(?:[\w-]{1,32}:)?svg[\s/>]/u.test(text.slice(at, at + 40));
  }
};
