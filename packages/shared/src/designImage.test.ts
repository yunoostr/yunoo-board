import { DESIGN_IMAGE_LIMITS } from "@yunoo/contracts";
import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { readDesignImage } from "./designImage.ts";

type Part = string | ReadonlyArray<number> | Uint8Array;
const bytesOf = (...parts: ReadonlyArray<Part>) =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === "string" ? [...part].map((letter) => letter.charCodeAt(0)) : [...part],
    ),
  );
const big = (value: number, size: number) =>
  Array.from({ length: size }, (_, at) => Math.floor(value / 256 ** (size - 1 - at)) % 256);
const little = (value: number, size: number) => big(value, size).toReversed();

const PNG = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10];
const pngPart = (type: string, data: Part = []) => {
  const inside = bytesOf(data);
  return bytesOf(big(inside.length, 4), type, inside, [0, 0, 0, 0]);
};
const pngSize = (width: number, height: number) =>
  pngPart("IHDR", [...big(width, 4), ...big(height, 4), 8, 6, 0, 0, 0]);
const png = (width: number, height: number, ...parts: ReadonlyArray<Uint8Array>) =>
  bytesOf(PNG, pngSize(width, height), ...parts, pngPart("IDAT", "pixels"), pngPart("IEND"));

const jpegPart = (marker: number, data: Part) => {
  const inside = bytesOf(data);
  return bytesOf([0xff, marker], big(inside.length + 2, 2), inside);
};
const jpegSize = (width: number, height: number) =>
  jpegPart(0xc0, [8, ...big(height, 2), ...big(width, 2), 1, 1, 0x11, 0]);
const PICTURE = bytesOf(jpegPart(0xda, [1, 1, 0, 0, 63, 0]), [1, 2, 0xff, 0, 3, 0xff, 0xd0, 4]);
const jpeg = (width: number, height: number, ...parts: ReadonlyArray<Uint8Array>) =>
  bytesOf([0xff, 0xd8], ...parts, jpegSize(width, height), PICTURE, [0xff, 0xd9]);
const JFIF = jpegPart(0xe0, "JFIF\0\u0001\u0001\0\0\u0001\0\u0001\0\0");
/** What a camera writes: how the photo is turned, then where it was taken. */
const camera = (orientation: number) =>
  jpegPart(
    0xe1,
    bytesOf(
      "Exif\0\0II*\0",
      [8, 0, 0, 0, 2, 0],
      [0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0],
      [0x25, 0x88, 4, 0, 1, 0, 0, 0, 38, 0, 0, 0],
      "48.8584N 2.2945E",
    ),
  );

const gifPicture = (width: number, height: number, at = 0) =>
  bytesOf(
    [0x2c, ...little(at, 2), ...little(0, 2), ...little(width, 2), ...little(height, 2), 0],
    [2, 2, 0x4c, 1, 0],
  );
const gif = (width: number, height: number, ...parts: ReadonlyArray<Uint8Array>) =>
  bytesOf(
    "GIF89a",
    [...little(width, 2), ...little(height, 2), 0x80, 0, 0, 0, 0, 0, 255, 255, 255],
    ...parts,
    [0x3b],
  );

const webpPart = (name: string, data: Part) => {
  const inside = bytesOf(data);
  return bytesOf(name, little(inside.length, 4), inside, inside.length % 2 === 1 ? [0] : []);
};
const lossy = (width: number, height: number) =>
  webpPart("VP8 ", [0x10, 0, 0, 0x9d, 1, 0x2a, ...little(width, 2), ...little(height, 2), 7, 7]);
const webp = (...parts: ReadonlyArray<Uint8Array>) => {
  const body = bytesOf("WEBP", ...parts);
  return bytesOf("RIFF", little(body.length, 4), body);
};
const wide = (flags: number, width: number, height: number) =>
  webpPart("VP8X", [flags, 0, 0, 0, ...little(width - 1, 3), ...little(height - 1, 3)]);

const read = (bytes: Uint8Array) => {
  const image = Result.getOrThrow(readDesignImage(bytes));
  // The browser's copy is read again by the server, which must find the very same file.
  expect(Result.getOrThrow(readDesignImage(image.bytes)).bytes).toEqual(image.bytes);
  return { ...image, text: String.fromCharCode(...image.bytes) };
};
const problem = (bytes: Uint8Array) => Result.getOrThrow(Result.flip(readDesignImage(bytes)));

describe("an image for a design", () => {
  it("tells its type and size from what it holds", () => {
    const sizes = [png(300, 200), jpeg(300, 200, JFIF), gif(300, 200, gifPicture(300, 200))]
      .concat(webp(lossy(300, 200)))
      .map(read)
      .map(({ mimeType, width, height }) => [mimeType, width, height]);
    expect(sizes).toEqual([
      ["image/png", 300, 200],
      ["image/jpeg", 300, 200],
      ["image/gif", 300, 200],
      ["image/webp", 300, 200],
    ]);
  });

  it("refuses all that is not one of these four", () => {
    for (const text of ["", "<svg xmlns='http://www.w3.org/2000/svg'/>", "%PDF-1.7", "BM", "II*\0"])
      expect(problem(bytesOf(text))).toBe("unknown-type");
  });

  it("refuses what is too large before it is decoded", () => {
    expect(problem(new Uint8Array(DESIGN_IMAGE_LIMITS.bytes + 1))).toBe("too-large");
    const sizes: ReadonlyArray<readonly [number, number]> = [
      [10_000, 10_000],
      [DESIGN_IMAGE_LIMITS.side + 1, 1],
    ];
    for (const [width, height] of sizes) {
      expect(problem(png(width, height))).toBe("too-many-pixels");
      expect(problem(jpeg(width, height))).toBe("too-many-pixels");
      expect(problem(gif(width, height, gifPicture(1, 1)))).toBe("too-many-pixels");
      expect(problem(gif(1, 1, gifPicture(width, height)))).toBe("too-many-pixels");
    }
    expect(problem(webp(lossy(16_383, 16_383)))).toBe("too-many-pixels");
  });

  it("refuses a file that is cut short, wherever it is", () => {
    const whole = [
      png(3, 2, pngPart("tEXt", "a")),
      jpeg(3, 2, JFIF, camera(6)),
      gif(3, 2, gifPicture(3, 2)),
      webp(wide(0, 3, 2), lossy(3, 2)),
    ];
    for (const file of whole) {
      for (let length = 12; length < file.length; length++) {
        const result = readDesignImage(file.subarray(0, length));
        expect(Result.isFailure(result) && result.failure).toBe("damaged");
      }
    }
  });

  it("refuses a size of nothing, and one said twice", () => {
    expect(problem(png(0, 5))).toBe("damaged");
    expect(problem(jpeg(5, 0))).toBe("damaged");
    expect(problem(jpeg(5, 5, jpegSize(4, 4)))).toBe("damaged");
    expect(problem(png(5, 5, pngSize(4, 4)))).toBe("damaged");
  });

  it("keeps nothing of where and how a photo was taken, except how it is turned", () => {
    const photo = read(
      jpeg(
        400,
        300,
        JFIF,
        camera(6),
        jpegPart(0xe1, "http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>2.2945E</x:xmpmeta>"),
        jpegPart(0xe2, "MPF\0another picture"),
        jpegPart(0xe2, "ICC_PROFILE\0colors"),
        jpegPart(0xed, "Photoshop 3.0\0Paris"),
        jpegPart(0xfe, "a comment"),
      ),
    );
    expect(photo).toMatchObject({ width: 300, height: 400, isTurned: true });
    expect(photo.text).toContain("ICC_PROFILE\0colors");
    for (const left of ["2.2945E", "xap", "MPF", "Paris", "a comment"]) {
      expect(photo.text).not.toContain(left);
    }
    expect(read(jpeg(400, 300, JFIF, camera(1))).text).not.toContain("Exif");
  });

  it("keeps no small picture beside a photo, nor what follows its colors", () => {
    const small = jpegPart(0xe0, "JFIF\0\u0001\u0002\u0001\0\u0048\0\u0048\u0004\u0004face");
    const file = jpeg(400, 300, small, small, jpegPart(0xee, "Adobe\0d\0\0\0\0\u0001Paris"));
    expect(read(file).bytes).toEqual(
      jpeg(
        400,
        300,
        jpegPart(0xe0, "JFIF\0\u0001\u0002\u0001\0\u0048\0\u0048\0\0"),
        jpegPart(0xee, "Adobe\0d\0\0\0\0\u0001"),
      ),
    );
    expect(read(jpeg(3, 2, jpegPart(0xe0, "JFIF\0"), jpegPart(0xee, "Adobe"))).bytes).toEqual(
      jpeg(3, 2),
    );
  });

  it("stops at a file made of too many parts", () => {
    const many = (part: Uint8Array) => {
      const parts = new Uint8Array(part.length * 60_000);
      for (let at = 0; at < parts.length; at += part.length) parts.set(part, at);
      return parts;
    };
    const joined = (...parts: ReadonlyArray<Uint8Array>) => new Uint8Array(Buffer.concat(parts));
    const start = png(3, 2).subarray(0, 33);
    const files = [
      joined(start, many(pngPart("IDAT")), png(3, 2).subarray(33)),
      joined(jpeg(3, 2).subarray(0, 2), many(jpegPart(0xfe, "")), jpeg(3, 2).subarray(2)),
      joined(
        gif(3, 2).subarray(0, 19),
        many(bytesOf([0x21, 0xfe, 0])),
        gifPicture(3, 2),
        bytesOf([0x3b]),
      ),
      joined(webp(lossy(3, 2)), many(webpPart("junk", ""))),
    ];
    for (const file of files) expect(problem(file)).toBe("damaged");
  });

  it("keeps nothing that comes after the picture", () => {
    const hidden = bytesOf("GPS 48.8584N");
    for (const file of [png(3, 2), jpeg(3, 2), gif(3, 2, gifPicture(3, 2))]) {
      expect(read(bytesOf(file, hidden)).text).not.toContain("GPS");
    }
  });

  it("drops the texts of the other three", () => {
    const comment = bytesOf([0x21, 0xfe, 5], "Paris", [0]);
    for (const { text } of [
      read(png(3, 2, pngPart("tEXt", "Paris"), pngPart("eXIf", "Paris"), pngPart("gAMA", "1234"))),
      read(gif(3, 2, comment, gifPicture(3, 2), comment)),
      read(
        webp(wide(0x0c, 3, 2), lossy(3, 2), webpPart("EXIF", "Paris"), webpPart("XMP ", "Paris")),
      ),
    ]) {
      expect(text).not.toContain("Paris");
    }
    expect(read(png(3, 2, pngPart("gAMA", "1234"))).text).toContain("gAMA");
  });

  it("keeps the first picture of an animation, and says so", () => {
    const control = bytesOf([0x21, 0xf9, 4, 1, 5, 0, 1, 0]);
    const loop = bytesOf([0x21, 0xff, 11], "NETSCAPE2.0", [3, 1, 0, 0, 0]);
    const moving = read(gif(9, 9, loop, control, gifPicture(9, 9), control, gifPicture(4, 4, 2)));
    expect(moving).toMatchObject({ width: 9, height: 9, wasAnimated: true });
    expect(moving.bytes).toEqual(gif(9, 9, control, gifPicture(9, 9)));

    const frame = (...parts: ReadonlyArray<Uint8Array>) =>
      webpPart("ANMF", bytesOf([0, 0, 0, 0, 0, 0, 8, 0, 0, 8, 0, 0, 50, 0, 0, 0], ...parts));
    const film = read(
      webp(
        wide(2, 9, 9),
        webpPart("ANIM", [0, 0, 0, 0, 0, 0]),
        frame(lossy(9, 9)),
        frame(lossy(4, 4)),
      ),
    );
    expect(film).toMatchObject({ width: 9, height: 9, wasAnimated: true });
    expect(film.bytes).toEqual(webp(lossy(9, 9)));

    const drawn = read(png(3, 2, pngPart("acTL", "12345678"), pngPart("fcTL", "times")));
    expect(drawn).toMatchObject({ wasAnimated: true });
    expect(drawn.bytes).toEqual(png(3, 2));
    expect(read(gif(9, 9, control, gifPicture(9, 9)))).toMatchObject({ wasAnimated: false });
  });

  it("keeps what is clear in a WebP, and its colors", () => {
    const image = read(
      webp(wide(0x30, 9, 9), webpPart("ICCP", "colors"), webpPart("ALPH", "clear"), lossy(9, 9)),
    );
    expect(image.text).toContain("ICCP");
    expect(image.text).toContain("ALPH");
    expect(image).toMatchObject({ width: 9, height: 9 });
  });
});
