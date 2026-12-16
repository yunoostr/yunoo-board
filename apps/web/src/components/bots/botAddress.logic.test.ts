import type { Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  findEnvironmentBot,
  hasSeveralEnvironments,
  legacyBotTarget,
  resolveLegacyBot,
  type EnvironmentBot,
} from "./botAddress.logic";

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

describe("legacyBotTarget", () => {
  const vps = "vps" as EnvironmentId;
  const base = {
    entries: [entry("vps", "arthur")],
    loaded: false,
    answered: [vps],
    primaryEnvironmentId: mac,
    botId: "arthur",
    gaveUp: false,
  };

  it("waits for the primary environment before taking another's bot", () => {
    expect(legacyBotTarget(base)).toEqual({ kind: "waiting" });
    expect(legacyBotTarget({ ...base, loaded: true })).toEqual({ kind: "waiting" });
  });

  it("takes the primary environment's bot as soon as it is here", () => {
    const entries = [entry("vps", "arthur"), entry("mac", "arthur")];
    expect(legacyBotTarget({ ...base, entries })).toEqual({ kind: "bot", entry: entries[1] });
  });

  it("falls back once the primary environment has answered without that bot", () => {
    const answered = [vps, mac];
    expect(legacyBotTarget({ ...base, answered, loaded: true })).toEqual({
      kind: "bot",
      entry: base.entries[0],
    });
    expect(legacyBotTarget({ ...base, answered, loaded: true, botId: "ghost" })).toEqual({
      kind: "none",
    });
  });

  it("does not wait for a primary environment that does not exist", () => {
    expect(legacyBotTarget({ ...base, primaryEnvironmentId: null, loaded: true })).toEqual({
      kind: "bot",
      entry: base.entries[0],
    });
  });

  it("gives up on an environment that never answers, but not while nothing is known", () => {
    expect(legacyBotTarget({ ...base, gaveUp: true })).toEqual({
      kind: "bot",
      entry: base.entries[0],
    });
    expect(legacyBotTarget({ ...base, entries: [], gaveUp: true })).toEqual({ kind: "waiting" });
  });
});

describe("hasSeveralEnvironments", () => {
  it("is true only when the bots come from more than one environment", () => {
    expect(hasSeveralEnvironments([])).toBe(false);
    expect(hasSeveralEnvironments([entry("mac", "a"), entry("mac", "b")])).toBe(false);
    expect(hasSeveralEnvironments([entry("mac", "a"), entry("vps", "a")])).toBe(true);
  });
});
