import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";

import { describe, expect, it } from "vite-plus/test";

import { badgeLabelWidth, badgeText, badgeTextWidth, fitBadgeText } from "./badgeText";

const FONT = NodeModule.createRequire(import.meta.url).resolve(
  "@expo-google-fonts/dm-sans/500Medium/DMSans_500Medium.ttf",
);

/** Reads a character's width in ems from the font file: `cmap` format 4, then `hmtx`. */
function fontWidths(path: string): (character: string) => number {
  const font = NodeFS.readFileSync(path);
  const u16 = (offset: number) => font.readUInt16BE(offset);
  const tables = new Map<string, number>();
  for (let index = 0; index < u16(4); index += 1) {
    const entry = 12 + index * 16;
    tables.set(font.toString("latin1", entry, entry + 4), font.readUInt32BE(entry + 8));
  }
  const table = (name: string) => tables.get(name)!;
  const cmap = table("cmap");
  const map = Array.from(
    { length: u16(cmap + 2) },
    (_, index) => cmap + font.readUInt32BE(cmap + 8 + index * 8),
  ).find((offset) => u16(offset) === 4)!;
  const segments = u16(map + 6) / 2;
  const glyphOf = (code: number) => {
    for (let index = 0; index < segments; index += 1) {
      if (code > u16(map + 14 + index * 2)) continue;
      const start = u16(map + 16 + segments * 2 + index * 2);
      const delta = u16(map + 16 + segments * 4 + index * 2);
      const rangeAt = map + 16 + segments * 6 + index * 2;
      const range = u16(rangeAt);
      const glyph = range === 0 ? code : u16(rangeAt + range + (code - start) * 2);
      return (glyph + delta) & 0xffff;
    }
    return 0;
  };
  const lastWidth = u16(table("hhea") + 34) - 1;
  const unitsPerEm = u16(table("head") + 18);
  return (character) =>
    u16(table("hmtx") + Math.min(glyphOf(character.codePointAt(0)!), lastWidth) * 4) / unitsPerEm;
}

const issue = { name: "Fix the login page on small screens", number: "ENG-12" };

it("knows the widths of the bundled font", () => {
  const widthOf = fontWidths(FONT);
  const characters = [
    ...Array.from({ length: 95 }, (_, index) => String.fromCharCode(32 + index)),
    ..."…’“”«»–·€œæßøØłđıďľ",
    ..."éèêëàâäçôöùûüñåÉÈÀÇÖÜĄęśżźčšžřğőű",
  ];
  const wrong = characters.filter(
    (character) => Math.abs(badgeTextWidth(character) - widthOf(character)) > 0.0011,
  );
  expect(wrong).toEqual([]);
});

describe("fitBadgeText", () => {
  it("shows the name, then its number", () => {
    expect(fitBadgeText(issue, 100)).toEqual({ text: issue.name, number: "ENG-12" });
    expect(fitBadgeText({ name: "Spring", number: null }, 100)).toEqual({
      text: "Spring",
      number: null,
    });
    // The native badge shows the link's address when it is given no text.
    expect(fitBadgeText({ name: "", number: "ENG-12" }, 100)).toEqual({
      text: "ENG-12",
      number: null,
    });
  });

  it("cuts the name and never the number, however little room there is", () => {
    for (let room = 0; room < 25; room += 0.25) {
      const label = fitBadgeText(issue, room);
      if (label.number === null) expect(label.text).toBe("ENG-12");
      else {
        expect(label.number).toBe("ENG-12");
        expect(badgeLabelWidth(label)).toBeLessThanOrEqual(room);
      }
    }
    expect(fitBadgeText(issue, 12)).toEqual({ text: "Fix the login pag…", number: "ENG-12" });
  });

  it("keeps the end of a site's host, which tells whose site it is", () => {
    const host = "linear.app.login.evil.example";
    expect(fitBadgeText({ name: `${host}/acme`, number: null, host }, 8).text).toMatch(
      /^….*evil\.example$/u,
    );
    // The host fits: its page gives way.
    expect(
      fitBadgeText({ name: "docs.example/a/long/page", number: null, host: "docs.example" }, 9)
        .text,
    ).toMatch(/^docs\.example\/.*…$/u);
  });

  it("drops what would reorder the number or break the line", () => {
    expect(fitBadgeText({ name: "Fix\u202e the\nlogin", number: "ENG-12" }, 100).text).toBe(
      "Fix  the login",
    );
  });

  it("does not leave half an emoji", () => {
    const family = "👨‍👩‍👧";
    for (let room = 0; room < 9; room += 0.2) {
      const { text } = fitBadgeText({ name: `ab${family}cdefgh`, number: null }, room);
      expect(text).not.toMatch(/\u200d…$/u);
    }
  });
});

describe("badgeText", () => {
  it("gives a name that comes late the room of the first one", () => {
    const first = "Fix the login page";
    const before = badgeText(first, { name: first, number: "ENG-12" }, 100);
    for (const name of [
      "Fix the login page on small screens",
      "Fix the login p.",
      "Fix login page",
    ]) {
      const after = badgeText(first, { name, number: "ENG-12" }, 100);
      expect(badgeLabelWidth(after) + after.spare).toBeCloseTo(badgeLabelWidth(before), 6);
      expect(after.number).toBe("ENG-12");
    }
    expect(badgeText(first, { name: issue.name, number: "ENG-12" }, 100).text).toMatch(
      /^Fix the login.*… *$/u,
    );
  });

  it("shows the accents that an address leaves out", () => {
    const current = { name: "Rentrée de janvier", number: null };
    expect(badgeText("Rentree de janvier", current, 100)).toEqual({
      text: current.name,
      number: null,
      spare: 0,
    });
  });

  it("keeps the first name when the real one is much shorter", () => {
    const first = "Fix the login page on small screens";
    expect(badgeText(first, { name: "Login", number: "ENG-12" }, 100)).toEqual({
      text: first,
      number: "ENG-12",
      spare: 0,
    });
  });
});
