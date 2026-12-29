// The automations of a server with everything a bot's request goes through, on a database in memory
// and a fake tracker. A secret the server keeps is written in the owner's automation.
import {
  type AutomationGraph,
  BotId,
  BotNotFoundError,
  type OrchestrationV2ThreadShell,
} from "@yunoo/contracts";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { TestClock } from "effect/testing";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as Bots from "../../bots/Bots.ts";
import * as RunAppData from "../../composio/RunAppData.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as KnownSecrets from "../../secrets/KnownSecrets.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { WorkflowForge } from "../../workflows/WorkflowForge.ts";
import { WorkflowDefinitions } from "../../workflows/WorkflowRuntime.ts";
import * as Workflows from "../../workflows/Workflows.ts";
import * as AutomationHistory from "../AutomationHistory.ts";
import * as AutomationInbox from "../AutomationInbox.ts";
import * as AutomationProposals from "../AutomationProposals.ts";
import * as AutomationReview from "../AutomationReview.ts";
import * as AutomationRuns from "../AutomationRuns.ts";
import * as Automations from "../Automations.ts";
import { fakeTracker, issueOf } from "./fakeTracker.ts";

export const SECRET = "planted-9f27c1d4e8b05a63";
const text = (value: string) => [{ text: value }];
const NAMES: Readonly<Record<string, string>> = { hugo: "Hugo", megumi: "Megumi" };

export const GRAPH: AutomationGraph = {
  trigger: { type: "issueOpened", project: "project-1", state: "Triage" },
  steps: [
    { id: "tell", title: "Me prévenir", type: "notify", message: text(`Clé ${SECRET}`) },
    {
      id: "ask",
      title: "Poser les questions",
      type: "issue",
      action: "comment",
      project: "project-1",
      issue: [{ ref: { step: "trigger", path: ["url"] } }],
      body: text("Deux questions"),
    },
  ],
  links: [
    { from: "trigger", to: "tell" },
    { from: "tell", to: "ask" },
  ],
};

export const setUp = Effect.fnUntraced(function* (
  /** The threads there are; without them, any that is not deleted is there. */
  shells?: ReadonlyMap<string, OrchestrationV2ThreadShell>,
  settings = { automationsEnabled: true },
  /** What the bots may read of runs; everything without it. */
  reader?: RunAppData.RunReader,
) {
  yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-26T09:00:00Z")));
  const files = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* files.makeTempDirectoryScoped({ prefix: "yunoo-proposals-" });
  yield* files.writeFileString(path.join(directory, "tracker-token.bin"), SECRET);
  const tracker = fakeTracker();
  tracker.issues.push(
    issueOf({ key: "52", createdAt: "2026-12-26T08:00:00.000Z", title: "Export vide" }),
  );
  const deletedThreads = new Set<string>();
  const layer = Layer.merge(AutomationProposals.layer, AutomationReview.layer).pipe(
    Layer.provideMerge(AutomationHistory.layer),
    Layer.provideMerge(AutomationRuns.layerTest),
    Layer.provideMerge(Layer.mergeAll(Automations.layer, AutomationInbox.layer)),
    Layer.provide(
      Layer.mergeAll(
        ManagedPolicy.layerTest(),
        Layer.mock(RunAppData.RunAppData)({ readerFor: () => Effect.succeed(reader) }),
        KnownSecrets.layer.pipe(
          Layer.provide(Layer.mock(ServerSecretStore.ServerSecretStore)({ directory })),
        ),
        Layer.mock(Workflows.Workflows)({
          get: () => Effect.succeed({ run: { resumesAt: null } } as never),
        }),
        Layer.mock(WorkflowDefinitions)({
          health: Effect.succeed({ stopped: false, aside: new Map(), unread: false }),
          read: Effect.succeed({ files: [] } as never),
        }),
        Layer.succeed(WorkflowForge, tracker.service),
        Layer.mock(Bots.Bots)({
          list: Effect.succeed({
            bots: Object.entries(NAMES).map(([id, name]) => ({ id: BotId.make(id), name })),
          } as never),
          get: (id) =>
            NAMES[id] === undefined
              ? Effect.fail(new BotNotFoundError({ id }))
              : Effect.succeed({ id, name: NAMES[id] } as never),
        }),
        ServerSettings.layerTest(settings),
        SecureRandom.layerWebCrypto,
        Digest.layerWebCrypto,
      ),
    ),
    Layer.provideMerge(
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id) =>
          Effect.succeed(
            shells !== undefined
              ? (shells.get(id) ?? null)
              : deletedThreads.has(id)
                ? null
                : ({ deletedAt: null } as never),
          ),
      }),
    ),
    Layer.provideMerge(SqlitePersistence.layerMemory),
  );
  return { tracker, layer, deletedThreads };
});

/** The owner's automation, published and on. */
export const owned = Effect.gen(function* () {
  const automations = yield* Automations.Automations;
  const { id } = yield* automations.create({ name: "Tri", graph: GRAPH });
  yield* automations.publish({ id, baseVersion: null, revision: 0 });
  yield* automations.setEnabled({ id, enabled: true });
  return id;
});
