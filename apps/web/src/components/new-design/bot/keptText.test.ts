import { beforeEach, expect, it } from "vite-plus/test";

import {
  dropText,
  forgetSaved,
  isTextConflict,
  keepOver,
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

/** A server that still has `text`. */
const has = (text: string) => async () => ({ text });

it("keeps the text when the server refuses it, and saves it on the next try", async () => {
  keepText(key, "old", "new");
  await saveKeptText(key, async () => "The server did not answer.", has("old"));
  expect(draft()).toEqual({ base: "old", text: "new", held: true });
  expect(useKeptTextStore.getState().errors[key]).toBe("The server did not answer.");

  await saveKeptText(key, async () => null, has("old"));
  expect(draft()).toBeUndefined();
  expect(useKeptTextStore.getState().errors[key]).toBeUndefined();
});

it("never sends a held text over one it was not typed on", async () => {
  keepText(key, "old", "mine");
  await saveKeptText(key, async () => "Lost", has("old"));
  const written: Array<string> = [];
  const save = async (text: string) => {
    written.push(text);
    return null;
  };
  keepText(key, "old", "mine, longer");
  await saveKeptText(key, save, has("theirs"));
  await saveKeptText(key, save, async () => ({ error: "Not connected." }));
  expect(written).toEqual([]);
  expect(draft()).toEqual({ base: "old", text: "mine, longer", held: true });
  expect(useKeptTextStore.getState().errors[key]).toBe("Not connected.");

  keepOver(key, "theirs");
  // Changed once more since the person chose.
  await saveKeptText(key, save, has("theirs again"));
  expect(written).toEqual([]);
  await saveKeptText(key, save, has("theirs"));
  expect(written).toEqual(["mine, longer"]);
  expect(draft()).toBeUndefined();
});

it("sends one text at a time, and ends with the last one typed", async () => {
  const sent: Array<string> = [];
  const answers: Array<() => void> = [];
  const save = (text: string) => {
    sent.push(text);
    return new Promise<null>((resolve) => answers.push(() => resolve(null)));
  };
  keepText(key, "", "a");
  const first = saveKeptText(key, save, has(""));
  keepText(key, "", "ab");
  void saveKeptText(key, save, has(""));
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

it("asks only when someone else changed the text under a held one", async () => {
  keepText(key, "old", "mine");
  expect(isTextConflict(key, draft(), "theirs")).toBe(false);
  await saveKeptText(key, async () => "Lost", has("old"));
  expect(isTextConflict(key, draft(), "old")).toBe(false);
  expect(isTextConflict(key, draft(), "mine")).toBe(false);
  expect(isTextConflict(key, draft(), "theirs")).toBe(true);
  // Its own words: they reached the server, their answer did not come back.
  keepText(key, "old", "mine, longer");
  expect(isTextConflict(key, draft(), "mine")).toBe(false);
  dropText(key);
  expect(isTextConflict(key, draft(), "theirs")).toBe(false);
});
