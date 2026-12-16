import { describe, expect, it } from "vite-plus/test";

import { isSettingsBotsList, settingsBotFromPath } from "./settingsBotPaths";

describe("settingsBotFromPath", () => {
  it("reads the environment and the bot", () => {
    expect(settingsBotFromPath("/settings/bots/vps%201/arthur/")).toEqual({
      environmentId: "vps 1",
      botId: "arthur",
    });
  });

  it("reads the old address without an environment", () => {
    expect(settingsBotFromPath("/settings/bots/arthur")).toEqual({
      environmentId: null,
      botId: "arthur",
    });
  });

  it("is null on the list and on other pages", () => {
    expect(settingsBotFromPath("/settings/bots")).toBeNull();
    expect(settingsBotFromPath("/settings/bots/")).toBeNull();
    expect(settingsBotFromPath("/settings/general")).toBeNull();
  });
});

describe("isSettingsBotsList", () => {
  it("is true on the list with or without a trailing slash, false on a bot", () => {
    expect(isSettingsBotsList("/settings/bots")).toBe(true);
    expect(isSettingsBotsList("/settings/bots/")).toBe(true);
    expect(isSettingsBotsList("/settings/bots/vps/arthur")).toBe(false);
    expect(isSettingsBotsList("/settings/scheduled-tasks")).toBe(false);
  });
});
