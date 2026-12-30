import { beforeEach, expect, it } from "vite-plus/test";

import {
  dropText,
  forgetSaved,
  isTextConflict,
  keepText,
  saveKeptText,
  serverText,
  useKeptTextStore,
} from "./keptText";

let key = "";
let next = 0;
beforeEach(() => {
  next += 1;
  key = `field-${next}`;
});

const draft = () => useKeptTextStore.getState().drafts[key];
const saved = () => useKeptTextStore.getState().saved[key];

it("keeps the text when the server refuses it, and saves it on the next try", async () => {
  keepText(key, "old", "new");
  await saveKeptText(key, async () => "The server did not answer.");
  expect(draft()).toEqual({ base: "old", text: "new" });
  expect(useKeptTextStore.getState().errors[key]).toBe("The server did not answer.");

  await saveKeptText(key, async () => null);
  expect(draft()).toBeUndefined();
  expect(useKeptTextStore.getState().errors[key]).toBeUndefined();
});

it("sends one text at a time, and ends with the last one typed", async () => {
  const sent: Array<string> = [];
  const answers: Array<() => void> = [];
  const save = (text: string) => {
    sent.push(text);
    return new Promise<null>((resolve) => answers.push(() => resolve(null)));
  };
  keepText(key, "", "a");
  const first = saveKeptText(key, save);
  keepText(key, "", "ab");
  void saveKeptText(key, save);
  expect(sent).toEqual(["a"]);
  answers[0]?.();
  await expect.poll(() => sent).toEqual(["a", "ab"]);
  answers[1]?.();
  await first;
  expect(draft()).toBeUndefined();
  // The list the server sends can still be the one from before either save.
  expect(serverText(saved(), "")).toBe("ab");
  expect(serverText(saved(), "a")).toBe("ab");
  forgetSaved(key);
  expect(serverText(saved(), "")).toBe("");
});

it("asks only when someone else changed the text under a kept one", async () => {
  keepText(key, "old", "mine");
  expect(isTextConflict(key, draft(), "old")).toBe(false);
  expect(isTextConflict(key, draft(), "mine")).toBe(false);
  expect(isTextConflict(key, draft(), "theirs")).toBe(true);
  // Its own words, back from the server before the answer to the save.
  await saveKeptText(key, async () => "Lost");
  expect(isTextConflict(key, { base: "old", text: "mine, longer" }, "mine")).toBe(false);
  dropText(key);
  expect(isTextConflict(key, draft(), "theirs")).toBe(false);
});
