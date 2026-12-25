import type { AutomationInboxItem } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { askedIn, questionBlocks } from "./questionBlocks";

const bot = (text: string) => ({ text, from: "bot" });
const issue = (text: string) => ({ text, from: "issue" });
const own = (text: string) => ({ text });
const study = "The change is small.\nYunoo merges nothing.";

it("sets apart what has lines to itself, each with where it comes from", () => {
  expect(questionBlocks([bot(study), own("\n\nTitle:\n"), issue("Crash"), own("\nOk?")])).toEqual([
    bot(study),
    own("Title:"),
    issue("Crash"),
    own("Ok?"),
  ]);
});

it("keeps a value of one line in the owner's sentence", () => {
  expect(questionBlocks([own("Close "), issue("VEL-55"), own(" now?")])).toEqual([
    own("Close VEL-55 now?"),
  ]);
  expect(questionBlocks([own("Closes: "), issue("VEL-55")])).toEqual([own("Closes: VEL-55")]);
  expect(questionBlocks([issue("VEL-55"), own(" can close")])).toEqual([own("VEL-55 can close")]);
});

it("sets apart a value of several lines, even inside the owner's sentence", () => {
  expect(questionBlocks([own("Review: "), bot(study), own(" Merge?")])).toEqual([
    own("Review:"),
    bot(study),
    own("Merge?"),
  ]);
  expect(questionBlocks([own("Review: "), bot("Fine.\u2028Yunoo merges it.")])).toHaveLength(2);
});

it("shows nothing for what is empty", () => {
  expect(questionBlocks([own("\n"), bot(" "), own("\n")])).toEqual([]);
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
