import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { DirectoryBot } from "../../state/bot-directory.logic";
import { newChatBotTiles, resolveNewChatProject } from "./new-chat.logic";

const atelier = EnvironmentId.make("atelier");
const portable = EnvironmentId.make("portable");

function project(
  id: string,
  environmentId: EnvironmentId,
  archivedAt: string | null = null,
): EnvironmentProject {
  return {
    environmentId,
    id: ProjectId.make(id),
    title: id,
    workspaceRoot: `/work/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    archivedAt,
  };
}

const boutique = project("boutique", atelier);
const blog = project("blog", atelier);
const notes = project("notes", portable);
const ref = (entry: EnvironmentProject) => ({
  environmentId: entry.environmentId,
  projectId: entry.id,
});
const both = new Set([atelier, portable]);

describe("resolveNewChatProject", () => {
  const base = {
    projects: [boutique, blog, notes],
    chosen: null,
    last: undefined,
    scope: null,
    connected: both,
  };

  it("keeps what was chosen in the sheet over the last project and the default", () => {
    const resolved = resolveNewChatProject({ ...base, chosen: ref(blog), last: ref(notes) });
    expect(resolved).toBe(blog);
  });

  it("opens on the last project a thread was started in", () => {
    expect(resolveNewChatProject({ ...base, last: ref(notes) })).toBe(notes);
  });

  it("falls back to the first project of the environment the tab shows", () => {
    expect(resolveNewChatProject({ ...base, scope: portable })).toBe(notes);
    expect(resolveNewChatProject({ ...base, scope: atelier })).toBe(boutique);
  });

  it("passes over a last project outside the shown environment", () => {
    expect(resolveNewChatProject({ ...base, last: ref(notes), scope: atelier })).toBe(boutique);
  });

  it("passes over a last project whose machine is not connected", () => {
    const resolved = resolveNewChatProject({
      ...base,
      last: ref(notes),
      connected: new Set([atelier]),
    });
    expect(resolved).toBe(boutique);
  });

  it("passes over an archived project, and has none when nothing is left", () => {
    const archived = project("archived", atelier, "2026-12-01T00:00:00.000Z");
    expect(
      resolveNewChatProject({ ...base, projects: [archived, notes], last: ref(archived) }),
    ).toBe(notes);
    expect(
      resolveNewChatProject({ ...base, projects: [archived], chosen: ref(archived) }),
    ).toBeNull();
    expect(resolveNewChatProject({ ...base, connected: new Set() })).toBeNull();
  });
});

describe("newChatBotTiles", () => {
  it("disables the bots of a machine that is not connected", () => {
    const bot = (offline: boolean) => ({ offline }) as DirectoryBot;
    const tiles = newChatBotTiles([bot(false), bot(true)]);
    expect(tiles.map((tile) => tile.disabled)).toEqual([false, true]);
  });
});
