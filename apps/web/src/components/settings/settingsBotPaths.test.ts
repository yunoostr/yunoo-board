import { describe, expect, it } from "vite-plus/test";

import { settingsBotFromPath } from "./settingsBotPaths";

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
