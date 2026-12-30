import { expect, it } from "vite-plus/test";

import { answersRoom } from "./answersRoom";

it("leaves lines of the request in sight with the largest text on a small phone", () => {
  // 667 points high, less the header, the message field and the gaps, at 3.57 times the size.
  const room = 445;
  const line = 20 * 3.57;
  expect(room - answersRoom(room, line)).toBeGreaterThanOrEqual(3 * line);
  // With the keyboard open there is little left: a button, and still some of the text.
  expect(answersRoom(160, line)).toBeLessThan(160);
});

it("does not hold back the answers at the usual sizes", () => {
  expect(answersRoom(560, 20)).toBeGreaterThan(450);
});
