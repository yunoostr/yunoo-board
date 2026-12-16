import type {
  Bot,
  BotId,
  EnvironmentId,
  ProjectId,
  ScopedProjectRef,
  ServerProvider,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  findEnvironmentBot,
  hasBotProviderReady,
  hasSeveralEnvironments,
  legacyBotTarget,
  resolveCreationEnvironmentId,
  resolveBotLaunchProject,
  resolveLegacyBot,
  type BotCreationOption,
  type EnvironmentBot,
} from "./botAddress.logic";

const bot = (id: string) => ({ id: id as BotId }) as Bot;
const entry = (environmentId: string, id: string): EnvironmentBot => ({
  environmentId: environmentId as EnvironmentId,
  bot: bot(id),
});
const mac = "mac" as EnvironmentId;
const vps = "vps" as EnvironmentId;
const lab = "lab" as EnvironmentId;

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

const option = (id: string, canCreate = true): BotCreationOption => ({
  environmentId: id as EnvironmentId,
  label: id,
  canCreate,
});

describe("resolveCreationEnvironmentId", () => {
  const options = [option("vps"), option("mac"), option("lab", false)];

  it("keeps the chosen environment while it allows creation", () => {
    expect(resolveCreationEnvironmentId(options, mac, vps)).toBe("vps");
  });

  it("defaults to the primary environment", () => {
    expect(resolveCreationEnvironmentId(options, mac, null)).toBe("mac");
  });

  it("falls back to the first environment that allows creation", () => {
    expect(resolveCreationEnvironmentId([option("lab", false), ...options], null, null)).toBe(
      "vps",
    );
    expect(resolveCreationEnvironmentId([option("mac", false), option("vps")], mac, null)).toBe(
      "vps",
    );
  });

  it("drops a choice that is gone or refused", () => {
    expect(resolveCreationEnvironmentId(options, mac, lab)).toBe("mac");
    expect(resolveCreationEnvironmentId(options, mac, "gone" as EnvironmentId)).toBe("mac");
  });

  it("is null when no environment allows it", () => {
    expect(resolveCreationEnvironmentId([option("mac", false)], mac, null)).toBeNull();
    expect(resolveCreationEnvironmentId([], null, null)).toBeNull();
  });
});

describe("hasBotProviderReady", () => {
  const provider = (driver: string, status: string, enabled = true) =>
    ({ driver, status, enabled }) as Pick<ServerProvider, "driver" | "enabled" | "status">;

  it("needs a ready Claude, Codex or OhMyPi", () => {
    expect(hasBotProviderReady([provider("claudeAgent", "ready")])).toBe(true);
    expect(hasBotProviderReady([provider("codex", "ready")])).toBe(true);
    expect(hasBotProviderReady([provider("omp", "ready")])).toBe(true);
  });

  it("ignores other drivers, unready and disabled providers", () => {
    expect(hasBotProviderReady([provider("cursor", "ready")])).toBe(false);
    expect(
      hasBotProviderReady([provider("codex", "error"), provider("claudeAgent", "ready", false)]),
    ).toBe(false);
    expect(hasBotProviderReady([])).toBe(false);
  });
});

describe("resolveBotLaunchProject", () => {
  const withProjects = (environmentId: string, projects: string[]): EnvironmentBot => ({
    environmentId: environmentId as EnvironmentId,
    bot: { ...bot("arthur"), projects: projects as ProjectId[] },
  });
  const project = (environmentId: string, id: string, extra: { archivedAt?: string } = {}) => ({
    environmentId: environmentId as EnvironmentId,
    id: id as ProjectId,
    archivedAt: null,
    ...extra,
  });
  const ref = (environmentId: string, projectId: string) =>
    ({ environmentId, projectId }) as ScopedProjectRef;

  it("starts in the first of the bot's projects that is still there", () => {
    const projects = [project("vps", "b"), project("vps", "c", { archivedAt: "x" })];
    expect(
      resolveBotLaunchProject({
        entry: withProjects("vps", ["gone", "c", "b"]),
        projects,
        defaultProjectRef: ref("mac", "d"),
      }),
    ).toEqual(ref("vps", "b"));
  });

  it("does not take a project of the same id on another environment", () => {
    expect(
      resolveBotLaunchProject({
        entry: withProjects("vps", ["a"]),
        projects: [project("mac", "a")],
        defaultProjectRef: null,
      }),
    ).toBeNull();
  });

  it("falls back to the default project only on the bot's environment", () => {
    const entry = withProjects("vps", []);
    expect(
      resolveBotLaunchProject({ entry, projects: [], defaultProjectRef: ref("vps", "d") }),
    ).toEqual(ref("vps", "d"));
    expect(
      resolveBotLaunchProject({ entry, projects: [], defaultProjectRef: ref("mac", "d") }),
    ).toBeNull();
  });
});
