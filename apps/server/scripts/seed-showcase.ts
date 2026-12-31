#!/usr/bin/env node

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EventId,
  IsoDateTime,
  ModelSelection,
  ProjectId,
  ProjectScript,
  ThreadId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Argument, Command } from "effect/cli";

import * as EventSink from "../src/orchestration-v2/EventSink.ts";
import * as EventStore from "../src/orchestration-v2/EventStore.ts";
import { importedMessageEvents } from "../src/orchestration-v2/importedHistory.ts";
import * as ProjectionStore from "../src/orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../src/orchestration-v2/ProjectStore.ts";
import * as OrchestrationEventStore from "../src/persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "../src/persistence/Sqlite.ts";

/** The projects and conversations the screenshot servers start with. */
export const ShowcaseSeed = Schema.Struct({
  modelSelection: ModelSelection,
  projects: Schema.Array(
    Schema.Struct({
      id: ProjectId,
      title: Schema.String,
      workspaceRoot: Schema.String,
      scripts: Schema.Array(ProjectScript),
      createdAt: IsoDateTime,
      updatedAt: IsoDateTime,
    }),
  ),
  threads: Schema.Array(
    Schema.Struct({
      id: ThreadId,
      projectId: ProjectId,
      title: Schema.String,
      branch: Schema.String,
      worktreePath: Schema.String,
      createdAt: IsoDateTime,
      updatedAt: IsoDateTime,
      settledAt: Schema.NullOr(IsoDateTime),
      snoozedAt: Schema.NullOr(IsoDateTime),
      snoozedUntil: Schema.NullOr(IsoDateTime),
      messages: Schema.Array(
        Schema.Struct({
          role: Schema.Literals(["user", "assistant"]),
          text: Schema.String,
          createdAt: IsoDateTime,
        }),
      ),
    }),
  ),
});

export class ShowcaseDatabaseExistsError extends Schema.TaggedError<ShowcaseDatabaseExistsError>()(
  "ShowcaseDatabaseExistsError",
  { databasePath: Schema.String },
) {
  override get message(): string {
    return `'${this.databasePath}' already exists. The showcase is only written to a new database.`;
  }
}

const decodeSeed = Schema.decodeEffect(Schema.fromJsonString(ShowcaseSeed));

const dateOrNull = (date: string | null) => (date === null ? null : DateTime.makeUnsafe(date));

const writeSeed = Effect.fn("seedShowcase.write")(function* (seed: typeof ShowcaseSeed.Type) {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const sink = yield* EventSink.EventSinkV2;
  for (const { id, createdAt, ...project } of seed.projects) {
    yield* projects.apply({
      sequence: 0,
      eventId: EventId.make(`showcase:project:${id}`),
      aggregateKind: "project",
      aggregateId: id,
      occurredAt: createdAt,
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        ...project,
        projectId: id,
        defaultModelSelection: seed.modelSelection,
        faviconPath: null,
        projectIcon: null,
        createdAt,
      },
    });
  }
  for (const thread of seed.threads) {
    const createdAt = DateTime.makeUnsafe(thread.createdAt);
    const settledAt = dateOrNull(thread.settledAt);
    yield* sink.write({
      events: [
        {
          id: EventId.make(`showcase:thread:${thread.id}`),
          type: "thread.created",
          threadId: thread.id,
          providerInstanceId: seed.modelSelection.instanceId,
          occurredAt: createdAt,
          payload: {
            createdBy: "user",
            creationSource: "server",
            id: thread.id,
            projectId: thread.projectId,
            title: thread.title,
            providerInstanceId: seed.modelSelection.instanceId,
            modelSelection: seed.modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: thread.branch,
            worktreePath: thread.worktreePath,
            activeProviderThreadId: null,
            historyOrigin: "v1_import",
            lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: thread.id },
            forkedFrom: null,
            createdAt,
            updatedAt: DateTime.makeUnsafe(thread.updatedAt),
            archivedAt: null,
            settledOverride: settledAt === null ? null : "settled",
            settledAt,
            snoozedAt: dateOrNull(thread.snoozedAt),
            snoozedUntil: dateOrNull(thread.snoozedUntil),
            lastVisitedAt: null,
            deletedAt: null,
          },
        },
        ...thread.messages.flatMap((message, index) =>
          importedMessageEvents({ prefix: "showcase", threadId: thread.id, index, message }),
        ),
      ],
    });
  }
});

/** Creates the database a screenshot server starts on, through the server's own stores. */
export const seedShowcase = Effect.fn("seedShowcase")(function* (
  databasePath: string,
  seed: typeof ShowcaseSeed.Type,
) {
  const fs = yield* FileSystem.FileSystem;
  if (yield* fs.exists(databasePath)) {
    return yield* new ShowcaseDatabaseExistsError({ databasePath });
  }
  yield* writeSeed(seed).pipe(
    Effect.provide(
      Layer.merge(EventSink.layer, ProjectStore.layer).pipe(
        Layer.provide(EventStore.layerFromOrchestrationEventStore),
        Layer.provide(ProjectionStore.layer),
        Layer.provide(OrchestrationEventStore.layer),
        Layer.provide(SqlitePersistence.layerFromPath(databasePath)),
      ),
    ),
  );
});

const seedShowcaseCommand = Command.make(
  "seed-showcase",
  { database: Argument.String("database"), seed: Argument.String("seed") },
  ({ database, seed }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* seedShowcase(database, yield* decodeSeed(yield* fs.readFileString(seed)));
    }),
).pipe(Command.withDescription("Create a screenshot server's database from a JSON file."));

if (import.meta.main) {
  Command.run(seedShowcaseCommand, { version: "0.0.0" }).pipe(
    Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layerDigest)),
    NodeRuntime.runMain,
  );
}
