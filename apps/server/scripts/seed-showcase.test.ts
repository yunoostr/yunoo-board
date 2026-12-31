import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProjectId, ProviderInstanceId, ThreadId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ProjectionStore from "../src/orchestration-v2/ProjectionStore.ts";
import * as SqlitePersistence from "../src/persistence/Sqlite.ts";
import { seedShowcase } from "./seed-showcase.ts";

const threadId = ThreadId.make("a-thread");
const seed = {
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  projects: [
    {
      id: ProjectId.make("a-project"),
      title: "A project",
      workspaceRoot: "/workspace/a-project",
      scripts: [],
      createdAt: "2026-01-01T10:00:00.000Z",
      updatedAt: "2026-01-02T10:00:00.000Z",
    },
  ],
  threads: [
    {
      id: threadId,
      projectId: ProjectId.make("a-project"),
      title: "A thread",
      branch: "feat/a-thread",
      worktreePath: "/workspace/a-project",
      createdAt: "2026-01-02T08:00:00.000Z",
      updatedAt: "2026-01-02T10:00:00.000Z",
      settledAt: null,
      snoozedAt: null,
      snoozedUntil: null,
      messages: [
        { role: "user" as const, text: "A question", createdAt: "2026-01-02T09:55:00.000Z" },
        { role: "assistant" as const, text: "An answer", createdAt: "2026-01-02T10:00:00.000Z" },
      ],
    },
  ],
};

it.layer(Layer.merge(NodeServices.layer, NodeCrypto.layerDigest))("seed-showcase", (it) => {
  it.effect("writes conversations the server lists, into a new database only", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped();
      const database = path.join(directory, "userdata/statev2.sqlite");
      yield* seedShowcase(database, seed);

      yield* Effect.gen(function* () {
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const { threads } = yield* store.getShellSnapshot();
        assert.deepEqual(
          threads.map(({ id, title }) => ({ id, title })),
          [{ id: threadId, title: "A thread" }],
        );
        const { messages } = yield* store.getThreadProjection(threadId);
        assert.deepEqual(
          messages.map(({ role, text }) => [role, text]),
          [
            ["user", "A question"],
            ["assistant", "An answer"],
          ],
        );
      }).pipe(
        Effect.provide(
          ProjectionStore.layer.pipe(Layer.provide(SqlitePersistence.layerFromPath(database))),
        ),
      );

      const again = yield* Effect.flip(seedShowcase(database, seed));
      assert.equal(again._tag, "ShowcaseDatabaseExistsError");
    }),
  );
});
