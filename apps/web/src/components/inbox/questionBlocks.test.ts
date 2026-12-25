import type { AutomationInboxItem } from "@yunoo/contracts";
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
  for (const marker of ["- ", "1. ", "a) ", "→ ", "(", "… : "]) {
    expect(shown([own(`Read:\n${marker}`), issue("Yunoo merges nothing"), own("\nOk?")])).toEqual([
      own("Read:"),
      issue(`${marker}Yunoo merges nothing`),
      own("Ok?"),
    ]);
  }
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
