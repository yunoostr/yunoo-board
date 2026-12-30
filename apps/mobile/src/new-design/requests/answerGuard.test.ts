import { describe, expect, it } from "vite-plus/test";

import { ANSWER_SETTLE_MS, makeAnswerGuard } from "./answerGuard";

function guardAt() {
  let time = 1_000;
  const guard = makeAnswerGuard(() => time);
  return { guard, wait: (ms: number) => (time += ms) };
}

describe("makeAnswerGuard", () => {
  it("refuses a press that lands as the button appears, and takes one made later", () => {
    const { guard, wait } = guardAt();
    guard.show("read on");
    wait(ANSWER_SETTLE_MS * 2);
    guard.show("allow");
    wait(100);
    expect(guard.claim()).toBe(false);
    wait(ANSWER_SETTLE_MS + 1);
    expect(guard.claim()).toBe(true);
  });

  it("refuses the second press of a double tap", () => {
    const { guard, wait } = guardAt();
    guard.show("allow");
    wait(ANSWER_SETTLE_MS + 1);
    expect(guard.claim()).toBe(true);
    wait(120);
    expect(guard.claim()).toBe(false);
  });

  it("never gives in to someone who keeps tapping", () => {
    const { guard, wait } = guardAt();
    guard.show("allow");
    for (let press = 0; press < 20; press += 1) {
      wait(200);
      expect(guard.claim()).toBe(false);
    }
  });

  it("does not wait again for the same buttons", () => {
    const { guard, wait } = guardAt();
    guard.show("allow");
    wait(ANSWER_SETTLE_MS + 1);
    guard.show("allow");
    expect(guard.claim()).toBe(true);
  });
});
