import { describe, expect, it } from "vite-plus/test";

import { insertIntoDraft, putCommandFirst } from "./composerInsertion";

const at = (start: number, end = start) => ({ start, end });

describe("insertIntoDraft", () => {
  it("puts a space before the piece only where a word ends", () => {
    expect(insertIntoDraft("", at(0), "$prix ")).toEqual({ text: "$prix ", cursor: 6 });
    expect(insertIntoDraft("Fais", at(4), "$prix ")).toEqual({ text: "Fais $prix ", cursor: 11 });
    expect(insertIntoDraft("Fais ", at(5), "@")).toEqual({ text: "Fais @", cursor: 6 });
  });

  it("takes the place of the selection and keeps what follows", () => {
    expect(insertIntoDraft("a bien c", at(2, 6), "@")).toEqual({ text: "a @ c", cursor: 3 });
  });

  it("holds a caret that a shorter draft left behind", () => {
    expect(insertIntoDraft("ab", at(9), "@")).toEqual({ text: "ab @", cursor: 4 });
  });
});

describe("putCommandFirst", () => {
  it("keeps the text after the command", () => {
    expect(putCommandFirst("  finir la page", "/goal ")).toEqual({
      text: "/goal finir la page",
      cursor: 6,
    });
  });
});
