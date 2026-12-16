import type { Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { findEnvironmentBot, resolveLegacyBot, type EnvironmentBot } from "./botAddress.logic";

const bot = (id: string) => ({ id: id as BotId }) as Bot;
const entry = (environmentId: string, id: string): EnvironmentBot => ({
  environmentId: environmentId as EnvironmentId,
  bot: bot(id),
});
const mac = "mac" as EnvironmentId;

describe("findEnvironmentBot", () => {
  it("tells two bots of the same id apart by environment", () => {
    const entries = [entry("mac", "arthur"), entry("vps", "arthur")];
    expect(findEnvironmentBot(entries, "vps", "arthur")).toBe(entries[1]);
    expect(findEnvironmentBot(entries, "other", "arthur")).toBeUndefined();
  });
});

describe("resolveLegacyBot", () => {
  it("prefers the primary environment's bot", () => {
    const entries = [entry("vps", "arthur"), entry("mac", "arthur")];
    expect(resolveLegacyBot(entries, mac, "arthur")).toBe(entries[1]);
  });

  it("falls back to the only bot of that id", () => {
    const entries = [entry("mac", "bea"), entry("vps", "arthur")];
    expect(resolveLegacyBot(entries, mac, "arthur")).toBe(entries[1]);
    expect(resolveLegacyBot(entries, null, "arthur")).toBe(entries[1]);
  });

  it("gives up on several bots without a primary one, and on none", () => {
    const entries = [entry("vps", "arthur"), entry("lab", "arthur")];
    expect(resolveLegacyBot(entries, mac, "arthur")).toBeNull();
    expect(resolveLegacyBot(entries, mac, "ghost")).toBeNull();
  });
});
