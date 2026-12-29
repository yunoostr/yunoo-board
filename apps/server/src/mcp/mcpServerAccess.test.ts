import { assert, describe, it } from "@effect/vitest";
import {
  BotId,
  BotNotFoundError,
  DEFAULT_SERVER_SETTINGS,
  type McpServerAccess,
  McpServerName,
  ProjectId,
  type ServerSettings as ServerSettingsValue,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as Bots from "../bots/Bots.ts";
import * as ServerSettings from "../serverSettings.ts";
import { mcpServerHolder, type McpServerThread, setMcpServerAccess } from "./mcpServerAccess.ts";
import { resolveAgentTools } from "./resolveAgentTools.ts";

const itadori = BotId.make("itadori");
const megumi = BotId.make("megumi");
const unreadable = BotId.make("unreadable");
const since = "2026-12-01T00:00:00.000Z";
const base = McpServerName.make("base");
const project = ProjectId.make("project-a");

const bots = Layer.mock(Bots.Bots)({
  get: (id) =>
    id === itadori || id === megumi
      ? Effect.succeed({ id, createdAt: since } as never)
      : id === unreadable
        ? Effect.succeed({
            id,
            createdAt: since,
            settingsNotice: "damaged",
          } as never)
        : Effect.fail(new BotNotFoundError({ id })),
});

const transport = { type: "http" as const, url: "https://base.example/mcp", headers: [] };
const settingsWith = (access?: McpServerAccess): ServerSettingsValue => ({
  ...DEFAULT_SERVER_SETTINGS,
  mcpServers: {
    base: { enabled: true, transport, ...(access === undefined ? {} : { access }) },
    other: { enabled: true, transport },
  },
  projectSettingsOverrides: {
    [project]: {
      mcpServers: { base: { enabled: true, transport }, own: { enabled: true, transport } },
    },
  },
});

const threads = {
  itadori: { botId: itadori },
  megumi: { botId: megumi },
  "opened by itadori": { originBot: { botId: itadori } },
  "itadori of a linked machine": { originBot: { botId: itadori, linkSessionId: "link" } },
  unreadable: { botId: unreadable },
  gone: { botId: BotId.make("gone") },
  "no bot": {},
} satisfies Record<string, McpServerThread>;

const serversOf = Effect.fnUntraced(function* (
  settings: ServerSettingsValue,
  thread: McpServerThread,
  projectId: ProjectId | null = null,
) {
  const holder = yield* mcpServerHolder(settings, thread, Option.some(yield* Bots.Bots));
  // A thread's switch turns a server on where settings have it off, never where it was kept back.
  return resolveAgentTools(settings, projectId, holder, {
    mcpServers: { base: true },
  }).servers.map((server) => server.name);
});

describe("who gets an MCP server", () => {
  it.effect("is everyone until the owner chooses, whatever is known of the bot", () =>
    Effect.gen(function* () {
      for (const thread of Object.values(threads)) {
        assert.deepEqual(yield* serversOf(settingsWith(), thread), ["base", "other"]);
        assert.deepEqual(yield* serversOf(settingsWith(), thread, project), [
          "base",
          "other",
          "own",
        ]);
      }
    }).pipe(Effect.provide(bots)),
  );

  it.effect("is only the bots chosen, and what they open, in every project", () =>
    Effect.gen(function* () {
      const having = Effect.fnUntraced(function* (access: McpServerAccess) {
        const names: Array<string> = [];
        for (const [name, thread] of Object.entries(threads)) {
          const own = yield* serversOf(settingsWith(access), thread);
          const inProject = yield* serversOf(settingsWith(access), thread, project);
          assert.include(own, "other");
          assert.include(inProject, "own");
          assert.equal(own.includes("base"), inProject.includes("base"));
          if (own.includes("base")) names.push(name);
        }
        return names;
      });
      assert.deepEqual(yield* having({ bots: [{ id: itadori, since }], withoutBot: false }), [
        "itadori",
        "opened by itadori",
      ]);
      assert.deepEqual(yield* having({ bots: [], withoutBot: true }), ["no bot"]);
      assert.deepEqual(yield* having({ bots: [], withoutBot: false }), []);
      // Another bot made under a chosen one's id, or one whose settings can't be read.
      assert.deepEqual(
        yield* having({
          bots: [
            { id: itadori, since: "2026-11-01T00:00:00.000Z" },
            { id: unreadable, since },
          ],
          withoutBot: false,
        }),
        [],
      );
    }).pipe(Effect.provide(bots)),
  );

  it.effect("is still the bots chosen for a name once only a project has a server under it", () =>
    Effect.gen(function* () {
      const { mcpServers, ...rest } = settingsWith();
      const { base: _removed, ...others } = mcpServers;
      const settings = {
        ...rest,
        mcpServers: others,
        keptMcpServerAccess: { base: { bots: [{ id: itadori, since }], withoutBot: false } },
      };
      const having: Array<string> = [];
      for (const [name, thread] of Object.entries(threads)) {
        if ((yield* serversOf(settings, thread, project)).includes("base")) having.push(name);
      }
      assert.deepEqual(having, ["itadori", "opened by itadori"]);
    }).pipe(Effect.provide(bots)),
  );
});

describe("choosing the bots", () => {
  const layer = Layer.mergeAll(
    bots,
    ServerSettings.ServerSettingsService.layerTest({
      mcpServers: { base: { enabled: true, transport } },
    }),
  );
  const saved = Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    return (yield* settings.getSettings).mcpServers.base;
  });

  it.effect("saves the choice, and opens the server again", () =>
    Effect.gen(function* () {
      const access = { bots: [{ id: itadori, since }], withoutBot: true };
      yield* setMcpServerAccess({ server: base, access, seen: null });
      assert.deepEqual(yield* saved, { enabled: true, transport, access });
      yield* setMcpServerAccess({ server: base, access: null, seen: access });
      assert.deepEqual(yield* saved, { enabled: true, transport });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a choice made on something that changed, and changes nothing", () =>
    Effect.gen(function* () {
      const none = { bots: [], withoutBot: false };
      const reason = (input: Parameters<typeof setMcpServerAccess>[0]) =>
        setMcpServerAccess(input).pipe(
          Effect.flip,
          Effect.map((error) => ("reason" in error ? error.reason : error._tag)),
        );
      const choosing = (id: BotId, date = since) => ({
        server: base,
        access: { bots: [{ id, since: date }], withoutBot: false },
        seen: null,
      });
      assert.equal(yield* reason({ server: base, access: none, seen: none }), "changed");
      assert.equal(
        yield* reason({ server: McpServerName.make("gone"), access: none, seen: null }),
        "server-gone",
      );
      assert.equal(yield* reason(choosing(BotId.make("gone"))), "bot-gone");
      assert.equal(yield* reason(choosing(itadori, "2026-11-01T00:00:00.000Z")), "bot-gone");
      assert.equal(yield* reason(choosing(unreadable)), "bot-gone");
      assert.deepEqual(yield* saved, { enabled: true, transport });
    }).pipe(Effect.provide(layer)),
  );
});
