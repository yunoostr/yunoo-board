import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import {
  BotId,
  McpServerName,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerSettings as ServerSettingsValue,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerSecretStore from "./auth/ServerSecretStore.ts";
import * as ServerConfig from "./config.ts";
import * as SqlitePersistence from "./persistence/Sqlite.ts";
import * as ManagedPolicy from "./policy/ManagedPolicy.ts";
import * as ServerSettings from "./serverSettings.ts";

const project = ProjectId.make("project-a");
const base = McpServerName.make("base");
const access = {
  bots: [{ id: BotId.make("itadori"), since: "2026-12-01T00:00:00.000Z" }],
  withoutBot: false,
};

/** What an owner may have written by hand, with a key everywhere one fits. */
const servers = {
  base: {
    enabled: true,
    transport: {
      type: "http",
      url: "https://base.example/s/url-key/mcp",
      headers: [{ name: "X-Key", value: "header-key", sensitive: false }],
    },
  },
  files: {
    enabled: false,
    transport: {
      type: "stdio",
      command: "/opt/command-key/files",
      args: ["--token", "args-key"],
      env: [{ name: "TOKEN", value: "env-key", sensitive: false }],
    },
  },
};
const file = {
  mcpServers: servers,
  projectSettingsOverrides: {
    [project]: {
      defaultAutoPull: false,
      mcpServers: { files: { enabled: true }, base: servers.base },
    },
  },
};

const layerWith = (settings: string) =>
  ServerSettings.layer.pipe(
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(ManagedPolicy.layerTest()),
    Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)),
    Layer.provideMerge(
      Layer.fresh(
        Layer.effect(
          ServerConfig.ServerConfig,
          Effect.gen(function* () {
            const config = yield* ServerConfig.ServerConfig;
            const fs = yield* FileSystem.FileSystem;
            yield* fs.writeFileString(config.settingsPath, settings);
            return config;
          }),
        ).pipe(
          Layer.provide(
            ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-mcp-settings-test-" }),
          ),
        ),
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

const service = ServerSettings.ServerSettingsService;
const onDisk = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString((yield* ServerConfig.ServerConfig).settingsPath);
});
const shownTo = (settings: ServerSettingsValue) =>
  ServerSettings.redactServerSettingsForClient(settings, { secretReferences: true });
const serversIn = (settings: ServerSettingsValue) => ({
  mcpServers: settings.mcpServers,
  project: settings.projectSettingsOverrides[project],
});

describe("MCP servers from before the choice of bots", () => {
  it.effect("stay as they were through a save, open to everyone", () =>
    Effect.gen(function* () {
      const settings = yield* service;
      const before = serversIn(yield* settings.getSettings);
      assert.notInclude(JSON.stringify(before), "access");
      const saved = yield* settings.updateSettings({ defaultAutoPull: true });
      assert.deepEqual(serversIn(saved), before);
      assert.deepEqual(JSON.parse(yield* onDisk).mcpServers, {
        base: servers.base,
        files: servers.files,
      });
    }).pipe(Effect.provide(layerWith(JSON.stringify(file)))),
  );

  it.effect.each([
    ["cut short", JSON.stringify(file).slice(0, -40)],
    [
      "with a server missing its address",
      JSON.stringify({ mcpServers: { ...servers, base: { transport: { type: "http" } } } }),
    ],
    [
      "with a choice of bots that can't be read",
      JSON.stringify({ mcpServers: { base: { ...servers.base, access: { bots: "itadori" } } } }),
    ],
  ] as const)("are neither given, erased nor rewritten from a file %s", ([, broken]) =>
    Effect.gen(function* () {
      const settings = yield* service;
      assert.deepEqual((yield* settings.getSettings).mcpServers, {});
      const refused = yield* Effect.flip(settings.updateSettings({ defaultAutoPull: true }));
      assert.equal(refused.operation, "read-file");
      const access = yield* Effect.flip(
        settings.updateMcpServerAccess(base, undefined, { bots: [], withoutBot: false }),
      );
      assert.equal(access._tag, "ServerSettingsError");
      assert.equal(yield* onDisk, broken);
    }).pipe(Effect.provide(layerWith(broken))),
  );
});

describe("MCP servers on a client", () => {
  it.effect("show no key, and come back whole from a client that changes something else", () =>
    Effect.gen(function* () {
      const settings = yield* service;
      const before = yield* settings.getSettings;
      const shown = shownTo(before);
      assert.notMatch(JSON.stringify(shown), /-key/);

      // Turning a server on, and a project's setting, both send the whole entry.
      const saved = yield* settings.updateSettings({
        mcpServers: { files: { ...shown.mcpServers.files!, enabled: true } },
        projectSettingsOverrides: {
          [project]: { ...shown.projectSettingsOverrides[project], defaultAutoPull: true },
        },
      });
      assert.deepEqual(serversIn(saved), {
        mcpServers: { ...before.mcpServers, files: { ...before.mcpServers.files!, enabled: true } },
        project: { ...before.projectSettingsOverrides[project], defaultAutoPull: true },
      });
    }).pipe(Effect.provide(layerWith(JSON.stringify(file)))),
  );

  it.effect("are refused with a hidden part that no longer fits, and nothing is saved", () =>
    Effect.gen(function* () {
      const settings = yield* service;
      const shown = shownTo(yield* settings.getSettings);
      yield* settings.updateSettings({
        mcpServers: {
          base: {
            enabled: true,
            transport: { type: "http", url: "https://moved.example/mcp", headers: [] },
          },
        },
      });
      const saved = JSON.parse(yield* onDisk).mcpServers;
      const refused = yield* Effect.flip(
        settings.updateSettings({ mcpServers: { base: shown.mcpServers.base! } }),
      );
      assert.equal(refused.operation, "write-hidden-value");
      assert.notMatch(refused.message, /example|-key/);
      assert.deepEqual(JSON.parse(yield* onDisk).mcpServers, saved);
    }).pipe(Effect.provide(layerWith(JSON.stringify(file)))),
  );
});

describe("the choice of bots", () => {
  it.effect("survives a restart, an old client and a project's own server", () =>
    Effect.gen(function* () {
      const settings = yield* service;
      yield* settings.updateMcpServerAccess(base, undefined, access);
      assert.deepEqual(JSON.parse(yield* onDisk).mcpServers.base, { ...servers.base, access });
      const { access: _unknown, ...old } = shownTo(yield* settings.getSettings).mcpServers.base!;
      const saved = yield* settings.updateSettings({ mcpServers: { base: old } });
      assert.deepEqual(saved.mcpServers.base?.access, access);
      yield* settings.updateProviderInstance({
        operation: "upsert",
        instanceId: ProviderInstanceId.make("codex-2"),
        instance: { driver: ProviderDriverKind.make("codex") },
      });
      assert.deepEqual((yield* settings.getSettings).mcpServers.base?.access, access);
    }).pipe(Effect.provide(layerWith(JSON.stringify(file)))),
  );
});
