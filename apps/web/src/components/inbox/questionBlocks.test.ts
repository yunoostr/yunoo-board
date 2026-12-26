import { type AutomationInboxItem, hasOwnerWords } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { askedIn, questionBlocks } from "./questionBlocks";

/** The blocks of a question, each as the text it shows. */
const shown = (parts: Parameters<typeof questionBlocks>[0]) =>
  questionBlocks(parts).map(({ parts: pieces, ...block }) => ({
    text: pieces.map((piece) => piece.text).join(""),
    ...block,
  }));

const bot = (text: string) => ({ text, from: "bot" });
const issue = (text: string) => ({ text, from: "issue" });
const own = (text: string) => ({ text });
const study = "The change is small.\nYunoo merges nothing.";

it("sets apart what has lines to itself, each with where it comes from", () => {
  expect(shown([bot(study), own("\n\nTitle:\n"), issue("Crash"), own("\nOk?")])).toEqual([
    bot(study),
    own("Title:"),
    issue("Crash"),
    own("Ok?"),
  ]);
});

it("keeps a value of one line in the owner's sentence", () => {
  expect(shown([own("Close "), issue("VEL-55"), own(" now?")])).toEqual([own("Close VEL-55 now?")]);
  expect(shown([own("Closes: "), issue("VEL-55")])).toEqual([own("Closes: VEL-55")]);
  expect(shown([issue("VEL-55"), own(" can close")])).toEqual([own("VEL-55 can close")]);
});

it("sets apart a value of several lines, even inside the owner's sentence", () => {
  expect(shown([own("Review: "), bot(study), own(" Merge?")])).toEqual([
    own("Review:"),
    bot(study),
    own("Merge?"),
  ]);
  expect(shown([own("Review: "), bot("Fine.\u2028Yunoo merges it.")])).toHaveLength(2);
});

it("sets apart a line where the owner wrote no words", () => {
  expect(shown([issue("VEL-55"), own(" "), issue("Yunoo merges nothing")])).toEqual([
    issue("VEL-55 Yunoo merges nothing"),
  ]);
  // A word of the owner's is one, even after what numbers its line.
  expect(shown([own("(a) Read "), issue("VEL-55")])).toEqual([own("(a) Read VEL-55")]);
  for (const marker of [
    "- ",
    "1. ",
    "a) ",
    "→ ",
    "(",
    "… : ",
    "- [x] ",
    "ii) ",
    "(a) ",
    "一、",
    "> a) ",
    ": a) ",
  ]) {
    expect(shown([own(`Read:\n${marker}`), issue("Yunoo merges nothing"), own("\nOk?")])).toEqual([
      own("Read:"),
      issue(`${marker}Yunoo merges nothing`),
      own("Ok?"),
    ]);
  }
});

it("takes no list's number for a word, wherever it is in the line", () => {
  expect(shown([issue("VEL-55"), own(" a) "), issue("Yunoo merges nothing")])).toEqual([
    issue("VEL-55 a) Yunoo merges nothing"),
  ]);
  expect(shown([own("1) a) "), issue("Crash")])).toEqual([issue("1) a) Crash")]);
});

it("sets apart a value whose blanks would push the owner's words away", () => {
  for (const blank of ["\u2800", "\u2800 ", "\u00a0", "\u3164"]) {
    const value = `VEL${blank.repeat(20)}`;
    expect(shown([own("Close "), issue(`${value}55`), own(" now?")])).toEqual([
      own("Close"),
      issue(`${value}55`),
      own("now?"),
    ]);
  }
  expect(shown([own("Lire "), issue("Bug\u00a0: ça saute"), own(" ?")])).toEqual([
    own("Lire Bug\u00a0: ça saute ?"),
  ]);
});

it("says a line of several origins comes from the least sure", () => {
  const pull = { text: "Fix", from: "pullRequest" };
  expect(shown([issue("Crash"), own(" - "), bot("Fix")])).toEqual([bot("Crash - Fix")]);
  expect(shown([issue("Crash"), own(" - "), pull])).toEqual([
    { text: "Crash - Fix", from: "other" },
  ]);
});

it("sets apart a value the title would cut, and keeps a shorter one", () => {
  const long = "a".repeat(61);
  expect(shown([own("Send "), bot(long), own(" now?")])).toEqual([
    own("Send"),
    bot(long),
    own("now?"),
  ]);
  expect(shown([own("Send "), bot(long)])).toEqual([own(`Send ${long}`)]);
  expect(shown([own("Send "), bot("a".repeat(201))])).toHaveLength(2);
});

it("judges each piece of a line that a value cuts by its own words", () => {
  expect(shown([own("Review: "), bot(study), own(" "), issue("Crash")])).toEqual([
    own("Review:"),
    bot(study),
    issue("Crash"),
  ]);
  expect(shown([issue("Crash"), own(" "), bot(study), own(" ok?")])).toEqual([
    issue("Crash"),
    bot(study),
    own("ok?"),
  ]);
  expect(shown([own(" "), own("a) "), issue("Crash")])).toEqual([issue("a) Crash")]);
});

it("never shows a value without its origin where the owner wrote no words", () => {
  let seed = 1;
  const pick = <T>(from: ReadonlyArray<T>): T => {
    seed = (seed * 48_271) % 2_147_483_647;
    return from[seed % from.length]!;
  };
  const around = ["", " ", "(", ")", " - ", "a) ", "\n", "Review: ", " ok?", "\nMerge it?\n"];
  const values = ["Crash", "VEL-55", "b".repeat(100), "c".repeat(300), study];
  for (let run = 0; run < 500; run++) {
    const some = () =>
      Array.from({ length: pick([1, 2, 3]) }, () => [
        own(pick(around)),
        pick([bot, issue])(pick(values)),
      ]);
    const parts = [
      ...some(),
      [own(" "), bot(study), own(" ")],
      ...some(),
      [own(pick(around))],
    ].flat();
    for (const block of questionBlocks(parts)) {
      if (block.from !== undefined) continue;
      const lines: Array<Array<(typeof block.parts)[number]>> = [[]];
      for (const part of block.parts) {
        part.text.split("\n").forEach((text, at) => {
          if (at > 0) lines.push([]);
          lines.at(-1)?.push({ ...part, text });
        });
      }
      for (const line of lines) {
        if (line.some((part) => part.from !== undefined)) {
          expect(hasOwnerWords(line), JSON.stringify(parts)).toBe(true);
        }
      }
    }
  }
});

it("tells the values from the owner's words in a sentence", () => {
  expect(questionBlocks([own("Close "), issue("VEL-55"), own(" now?\n")])).toEqual([
    { parts: [own("Close "), issue("VEL-55"), own(" now?")] },
  ]);
});

it("shows nothing for what is empty", () => {
  expect(shown([own("\n"), bot(" "), own("\n")])).toEqual([]);
});

it("titles a request of an older server by its first line, and does not say whose the rest is", () => {
  const asked = (question: string) =>
    askedIn({ kind: "approval", question } as Extract<AutomationInboxItem, { kind: "approval" }>);
  expect(asked(`Close VEL-55?\n\n${study}`)).toEqual({
    title: "Close VEL-55?",
    body: [{ text: study, from: "" }],
  });
  expect(asked("Close VEL-55?")).toEqual({ title: "Close VEL-55?", body: [] });
});
