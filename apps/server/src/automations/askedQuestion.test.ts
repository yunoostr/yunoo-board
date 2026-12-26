import { describe, expect, it } from "vite-plus/test";

import { askedOf, maskedParts } from "./askedQuestion.ts";

const bot = (text: string) => ({ text, from: "bot" });
const issue = (text: string) => ({ text, from: "issue" });
const own = (text: string) => ({ text });
const study = "Is it safe?\nThe change is small.\nI would merge it.";

describe("askedOf", () => {
  it("takes the owner's line after a long answer of a bot", () => {
    expect(askedOf([bot(study), own("\n\nMerge it?")], "Review")).toEqual({
      title: "Merge it?",
      body: [bot(study)],
    });
  });

  it("does not take an issue's title that follows a bot's answer", () => {
    expect(
      askedOf([bot(study), own("\n"), issue("Crash at start"), own("\nClose it?")], "Review").title,
    ).toBe("Close it?");
  });

  it("keeps the owner's line whole around a value", () => {
    expect(
      askedOf([own("Close "), issue("VEL-55"), own(": "), issue("Crash at start")], "Review"),
    ).toEqual({ title: "Close VEL-55: Crash at start", body: [] });
  });

  it("takes only the first line of a value that has several, and keeps it all below", () => {
    const parts = [own("Send "), bot(study), own(" now?")];
    expect(askedOf(parts, "Review")).toEqual({ title: "Send Is it safe?… now?", body: parts });
  });

  it("cuts a long value before the owner's words", () => {
    const { title, body } = askedOf([issue("a".repeat(500)), own(" can close")], "Review");
    expect(title).toBe(`${"a".repeat(60)}… can close`);
    expect(body).toEqual([issue("a".repeat(500)), own(" can close")]);
  });

  it("breaks the line where a value ends with a line break", () => {
    expect(askedOf([bot(`${study}\n`), own("Merge it?")], "Review").title).toBe("Merge it?");
  });

  it("says the title is a bot's when the owner wrote no words", () => {
    expect(askedOf([bot(study), own("\n\n"), bot("Merge it?")], "Review")).toEqual({
      title: "Merge it?",
      titleFrom: "bot",
      body: [bot(study)],
    });
  });

  it("prefers a bot's answer to an issue's title when the owner wrote no words", () => {
    expect(askedOf([issue("Crash at start"), own("\n"), bot("Close it?")], "Review")).toMatchObject(
      { title: "Close it?", titleFrom: "bot" },
    );
  });

  it("falls back to the automation's name", () => {
    expect(askedOf([bot(study)], "Review")).toEqual({ title: "Review", body: [bot(study)] });
    expect(askedOf([], "Review")).toEqual({ title: "Review", body: [] });
  });

  it("keeps whole a sentence that goes on below", () => {
    const parts = [bot(study), own("\nMerge it,\nor wait for Monday?")];
    expect(askedOf(parts, "Review")).toEqual({ title: "Merge it,", body: parts });
  });

  it("keeps the spaces around a value, and only one", () => {
    expect(askedOf([own("Send"), issue("  VEL-5 "), own("now?")], "Review").title).toBe(
      "Send VEL-5 now?",
    );
    const long = askedOf([own("Send"), issue(` ${"a".repeat(80)} `), own("now?")], "Review");
    expect(long.title).toBe(`Send ${"a".repeat(60)}… now?`);
  });

  it("takes no bullet or number for the owner's words", () => {
    for (const marker of [
      "- ",
      "1. ",
      "• ",
      "a) ",
      "- 12) ",
      "2026: ",
      "- [x] ",
      "(ii) ",
      "一、",
      "> a) ",
      ": a) ",
    ]) {
      expect(askedOf([own(marker), issue("Yunoo merges nothing")], "Review").titleFrom).toBe(
        "issue",
      );
    }
    // A Chinese character says something by itself, unless it is a number.
    expect(askedOf([own("关) "), issue("VEL-55")], "Review").titleFrom).toBeUndefined();
    const after = [issue("VEL-55"), own(" a) "), issue("Yunoo merges nothing")];
    expect(askedOf(after, "Review").titleFrom).toBe("issue");
    expect(askedOf([own("I. Close "), issue("VEL-55")], "Review").titleFrom).toBeUndefined();
  });

  it("takes a line of the owner's that has no letter, but not a list's number", () => {
    expect(askedOf([bot("Merge it"), own("\n42?")], "Review")).toEqual({
      title: "42?",
      body: [bot("Merge it")],
    });
    expect(askedOf([own("1.\n"), bot("Merge it")], "Review")).toMatchObject({
      title: "Merge it",
      titleFrom: "bot",
    });
  });

  it("says a title of several origins comes from the least sure", () => {
    const pull = { text: "Fix", from: "pullRequest" };
    expect(askedOf([issue("Crash"), own(": "), pull], "Review").titleFrom).toBe("other");
    expect(askedOf([issue("Crash"), own(": "), bot("Fix")], "Review").titleFrom).toBe("bot");
  });

  it("does not let a value turn the owner's words round", () => {
    expect(askedOf([own("Close "), issue("a\u202Eb\u2066"), own(" now?")], "Review").title).toBe(
      "Close ab now?",
    );
  });

  it("keeps one space where a value has many blanks, those that do not look like one included", () => {
    const blanks = ["\u3164", "\u2800", "\u200b", "\u00a0", "\u2060"].map((each) => each.repeat(9));
    const parts = [own("Close "), issue(`VEL${blanks.join("")}55`), own("?")];
    expect(askedOf(parts, "Review")).toEqual({ title: "Close VEL 55…?", body: parts });
  });

  it("reads long text in one pass", () => {
    const long = `a${" ".repeat(100_000)}b`;
    const started = process.cpuUsage().user;
    const { title } = askedOf([own("Close it?\n"), issue(long)], "Review");
    expect(title).toBe("Close it?");
    expect(process.cpuUsage().user - started).toBeLessThan(1_000_000);
  });

  it("takes any line break for one", () => {
    expect(
      askedOf([bot("Fine.\u2028Yunoo merges it."), own("\r\nMerge it?")], "Review").title,
    ).toBe("Merge it?");
  });
});

describe("maskedParts", () => {
  const mask = (text: string) => text.replaceAll("sk_live_1234", "***");

  it("withholds a secret in the part it is in", () => {
    expect(maskedParts(mask, [own("Send "), bot("sk_live_1234")])).toEqual([
      own("Send "),
      bot("***"),
    ]);
  });

  it("withholds one that runs over two parts, and never says it is the owner's", () => {
    expect(maskedParts(mask, [own("Send sk_live"), bot("_1234 now")])).toEqual([
      bot("Send *** now"),
    ]);
  });
});
