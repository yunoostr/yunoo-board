import { describe, expect, it } from "vite-plus/test";

import { opensAsBinaryMedia, opensAsSvg } from "./mediaSignature.ts";

const text = (value: string) => new TextEncoder().encode(value);
const bytes = (...values: ReadonlyArray<number | string>) =>
  Uint8Array.from(
    values.flatMap((value) => (typeof value === "string" ? [...text(value)] : [value])),
  );

describe("opensAsBinaryMedia", () => {
  it.each([
    ["JPEG", bytes(0xff, 0xd8, 0xff, 0xe0)],
    ["GIF", bytes("GIF89a", 1, 0)],
    ["WebP", bytes("RIFF", 1, 2, 3, 4, "WEBPVP8 ")],
    ["BMP", bytes("BM", 1, 2, 3, 4, 0, 0, 0, 0)],
    ["HEIC", bytes(0, 0, 0, 24, "ftypheic")],
    ["QuickTime", bytes(0, 0, 0, 8, "wide")],
    ["WebM", bytes(0x1a, 0x45, 0xdf, 0xa3)],
    ["WAV", bytes("RIFF", 1, 2, 3, 4, "WAVEfmt ")],
    ["Ogg", bytes("OggS", 0, 2)],
    ["MP3 with a tag", bytes("ID3", 3, 0)],
    ["MP3 without one", bytes(0xff, 0xfb, 0x90, 0x64)],
    ["AAC", bytes(0xff, 0xf1, 0x50, 0x80)],
  ])("knows %s", (_, head) => {
    expect(opensAsBinaryMedia(head)).toBe(true);
  });

  it.each([
    ["TypeScript", text('import * as Effect from "effect/Effect";\n')],
    ["text in G, as a transport stream's packets open", text("G".repeat(1_000))],
    ["UTF-16 text", bytes(0xff, 0xfe, 0x69, 0, 0x6d, 0)],
    ["words a format also opens with", text("BM is a word, ID3 is a tag, free as in beer")],
    ["a word where a box has its name", text("let free = 1;")],
    ["a PDF", text("%PDF-1.7\n")],
    ["an archive", bytes("PK", 3, 4, 20, 0)],
    ["a program", bytes(0x7f, "ELF", 2, 1, 1, 0)],
    ["nothing", bytes()],
  ])("refuses %s", (_, head) => {
    expect(opensAsBinaryMedia(head)).toBe(false);
  });
});

describe("opensAsSvg", () => {
  it.each([
    "<svg/>",
    '\uFEFF<?xml version="1.0"?>\n<!-- made by > hand --><svg viewBox="0 0 1 1">',
    '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "svg11.dtd"><svg>',
    '<!DOCTYPE svg [\n<!ENTITY ns "http://ns.example">\n]>\n<svg xmlns="&ns;">',
    "<svg:svg xmlns:svg='http://www.w3.org/2000/svg'>",
  ])("knows %s", (document) => {
    expect(opensAsSvg(text(document))).toBe(true);
  });

  it.each(["<html><svg/></html>", "const icon = '<svg/>';", "<!-- <svg/>", "<svgfoo>", ""])(
    "refuses %s",
    (document) => {
      expect(opensAsSvg(text(document))).toBe(false);
    },
  );
});
