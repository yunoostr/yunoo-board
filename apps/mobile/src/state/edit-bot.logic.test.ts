import type { BotYunooPicture } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import { type BotWrite, saveBotEdit } from "./edit-bot.logic";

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
