import { expect, it } from "vite-plus/test";

import { waveformPath } from "./VoiceInputPill";

it("draws the newest level at the end, only as many as fit, and silence as a dot", () => {
  const lines = waveformPath([1, 1, 0.5, 0], 12).split("M").slice(1);
  expect(lines).toEqual(["10 7.95v0.10", "6 4.00v8.00", "2 0.00v16.00"]);
});
