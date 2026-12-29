import type { BotYunooPicture } from "@yunoo/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { afterEditTry, type BotWrite, NO_EDIT_TRIES, saveBotEdit } from "./edit-bot.logic";

const picture = { kind: "yunoo", color: "#e5534b", accessory: "beret" } satisfies BotYunooPicture;
const edit = { profile: { name: "Lou" }, picture };
const setup = (profile: BotWrite, face: BotWrite) => ({
  update: vi.fn(() => Promise.resolve(profile)),
  setPicture: vi.fn(() => Promise.resolve(face)),
});
const ok = { status: "ok" } as const;
const refused = { status: "failed", refused: true } as const;
const unanswered = { status: "failed", refused: false } as const;

it("leaves the face alone when the name did not go through", async () => {
  const deps = setup(unanswered, ok);
  expect(await saveBotEdit(deps, edit)).toEqual({ ...unanswered, profileSaved: false });
  expect(deps.setPicture).not.toHaveBeenCalled();
});

it("says that the name is saved when only the face failed", async () => {
  expect(await saveBotEdit(setup(ok, refused), edit)).toEqual({ ...refused, profileSaved: true });
  expect(await saveBotEdit(setup(ok, refused), { picture })).toEqual({
    ...refused,
    profileSaved: false,
  });
});

describe("what the screen says after several tries", () => {
  const face = { picture };
  const nothing = { ...refused, profileSaved: false };
  const first = (outcome: Parameters<typeof afterEditTry>[2]) =>
    afterEditTry(NO_EDIT_TRIES, edit, outcome);

  it("says that nothing changed only when every try was refused", () => {
    expect(first(nothing).notice).toBe("refused");
    expect(afterEditTry(first(nothing), edit, nothing).notice).toBe("refused");
  });

  it("remembers the saved name when the face is refused again", () => {
    const half = first({ ...refused, profileSaved: true });
    expect(half.notice).toBe("face-refused");
    expect(afterEditTry(half, face, nothing).notice).toBe("face-refused");
    // Another name was typed since: that one is not saved, but the bot did change.
    expect(afterEditTry(half, edit, nothing).notice).toBe("refused-after-change");
  });

  it("keeps the doubt of a lost answer through a refusal", () => {
    const lost = first({ ...unanswered, profileSaved: false });
    expect(lost.notice).toBe("unanswered");
    expect(afterEditTry(lost, edit, nothing)).toMatchObject({
      notice: "refused-after-change",
      unanswered: true,
    });
    const lostFace = first({ ...unanswered, profileSaved: true });
    expect(afterEditTry(lostFace, face, nothing).notice).toBe("face-unanswered");
  });
});
