import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AutomationStorageError, type WorkflowRunsSnapshot } from "@yunoo/contracts";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import WorkflowsMigration from "../persistence/Migrations/110_Workflows.ts";
import WorkflowSkippedRunsMigration from "../persistence/Migrations/113_WorkflowSkippedRuns.ts";
import WorkflowRunTagsMigration from "../persistence/Migrations/115_WorkflowRunTags.ts";
import WorkflowMailSenderMigration from "../persistence/Migrations/117_WorkflowMailSender.ts";
import WorkflowPoolsMigration from "../persistence/Migrations/118_WorkflowPools.ts";
import WorkflowRunSubjectMigration from "../persistence/Migrations/119_WorkflowRunSubject.ts";
import WorkflowOpenedRunReceiptsMigration from "../persistence/Migrations/122_WorkflowOpenedRunReceipts.ts";
import WorkflowRunTagIndexMigration from "../persistence/Migrations/123_WorkflowRunTagIndex.ts";
import WorkflowRunResultPreviewsMigration from "../persistence/Migrations/131_WorkflowRunResultPreviews.ts";
import AutomationRunsMigration from "../persistence/Migrations/148_AutomationRuns.ts";
import AutomationHistoryMigration from "../persistence/Migrations/156_AutomationHistory.ts";
import AgentStepSentMigration from "../persistence/Migrations/167_AgentStepSent.ts";
import WorkflowRunSourcesMigration from "../persistence/Migrations/172_WorkflowRunSources.ts";
import { secretMask } from "@yunoo/shared/secretMask";
import { WITHHELD } from "../scheduledTasks/webhookUrlToken.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import { makeServerStop, ServerStop } from "../serverStop.ts";
import { type AgentResult, WorkflowAgents } from "./WorkflowAgents.ts";
import { every, Tick, webhook, WebhookRequest } from "./triggers.ts";
import * as WorkflowEngine from "./WorkflowEngine.ts";
import * as WorkflowRuntime from "./WorkflowRuntime.ts";
import { step, wait, workflow, type WorkflowDefinition } from "./workflow.ts";
import * as Workflows from "./Workflows.ts";
import * as WorkflowStore from "./WorkflowStore.ts";

/** Waits to be let go. */
const hold = `yunoo.workflow("hold", { version: 1, payload: Schema.Struct({}), returns: Schema.String }, () =>
  Effect.map(yunoo.wait("go", { returns: Schema.String }), (said) => Option.getOrElse(said, () => "nobody")),
);
`;
const greet = (says: string, name = "greet") => `const { workflow } = yunoo;
workflow("${name}", { version: 1, payload: Schema.Struct({}), returns: Schema.String }, () =>
  Effect.succeed(${JSON.stringify(says)}),
);
`;

/**
 * A folder holding `hold.ts`, and the workflow runtime over it on a fresh database. `engine`
 * stands in for the real one, which needs the clock to run for as long as it is up.
 */
const setup = Effect.fn("setup")(function* (
  wrap: (
    fileSystem: FileSystem.FileSystem,
    folder: { readonly path: string; readonly info: FileSystem.File.Info },
  ) => FileSystem.FileSystem = (fileSystem) => fileSystem,
  engine?: (definitions: ReadonlyArray<WorkflowDefinition>) => Layer.Layer<Workflows.Workflows>,
  agents?: WorkflowAgents["Service"],
  store?: typeof WorkflowStore.layer,
  more?: WorkflowRuntime.MoreDefinitions,
  /** Keeps the database open while one engine replaces another, as the server does. */
  staysOpen = false,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-workflow-defs-" });
  const directory = path.join(home, "workflows");
  const at = (name: string) => path.join(directory, name);
  yield* fileSystem.makeDirectory(directory);
  yield* fileSystem.writeFileString(at("hold.ts"), hold);
  const file = NodeSqliteClient.layer({ filename: path.join(home, "state.sqlite") });
  const database = staysOpen ? Layer.succeedContext(yield* Layer.build(file)) : file;
  yield* Effect.provide(
    Effect.andThen(WorkflowsMigration, WorkflowSkippedRunsMigration).pipe(
      Effect.andThen(WorkflowRunTagsMigration),
      Effect.andThen(WorkflowMailSenderMigration),
      Effect.andThen(WorkflowPoolsMigration),
      Effect.andThen(WorkflowRunSubjectMigration),
      Effect.andThen(WorkflowOpenedRunReceiptsMigration),
      Effect.andThen(WorkflowRunTagIndexMigration),
      Effect.andThen(WorkflowRunResultPreviewsMigration),
      Effect.andThen(AutomationRunsMigration),
      Effect.andThen(AutomationHistoryMigration),
      Effect.andThen(AgentStepSentMigration),
      Effect.andThen(WorkflowRunSourcesMigration),
    ),
    database,
  );
  const folder = { path: directory, info: yield* fileSystem.stat(directory) };
  const made = WorkflowRuntime.make(
    Effect.succeed(
      (definitions: ReadonlyArray<WorkflowDefinition>) =>
        engine?.(definitions) ??
        WorkflowEngine.layer(definitions, store).pipe(
          Layer.provide(
            agents === undefined
              ? Layer.mock(WorkflowAgents)({})
              : Layer.succeed(WorkflowAgents, agents),
          ),
          Layer.provide(database),
          Layer.provide(NodeCrypto.layer),
        ),
    ),
    directory,
    Effect.succeed(true),
    more,
  ).pipe(Effect.provideService(FileSystem.FileSystem, wrap(fileSystem, folder)));
  return { fileSystem, at, directory, database, made, runtime: Layer.effectContext(made) };
});

it.effect(
  "every file in the folder defines workflows, and a saved file is verified before it runs",
  () =>
    Effect.gen(function* () {
      const changed = yield* Queue.unbounded<FileSystem.WatchEvent>();
      const { fileSystem, at, runtime } = yield* setup((fileSystem) => ({
        ...fileSystem,
        watch: () => Stream.fromQueue(changed),
      }));
      const writeOutside = (name: string, contents: string) =>
        fileSystem
          .writeFileString(at(name), contents)
          .pipe(Effect.andThen(Queue.offer(changed, { _tag: "Update", path: at(name) })));

      yield* Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
        const held = yield* workflows.start("hold", {}, { idempotencyKey: "h" });
        yield* workflows.waitFor(held.runId, (run) => run.status === "waiting");

        // A file that does not parse is not written, and says where it breaks.
        const broken = yield* definitions.save("greet.ts", "yunoo.workflow(\n  'x',\n];\n");
        assert.isFalse(broken.changed);
        assert.deepStrictEqual(
          broken.problems.map((problem) => [problem.file, problem.line]),
          [["greet.ts", 3]],
        );
        // Nor is one that defines what another file already does, or drops what a run needs.
        const twice = yield* definitions.save("again.ts", hold);
        assert.include(
          twice.problems[0]?.message ?? "",
          "hold@1 is defined twice, in again.ts and hold.ts",
        );
        const dropped = yield* definitions.save("hold.ts", greet("hello"));
        assert.include(
          dropped.problems[0]?.message ?? "",
          "hold@1 is no longer defined, and 1 of its runs",
        );
        // Nor one that exports something shaped like a workflow without what the engine walks.
        const shaped = yield* definitions.save(
          "shaped.ts",
          'export default [{ name: "shaped", version: 1, body: () => Effect.void }];\n',
        );
        assert.include(shaped.problems[0]?.message ?? "", "is not a workflow");
        // Nor one with an option nothing reads, or a time a schedule cannot fire at.
        const misspelt = yield* definitions.save(
          "misspelt.ts",
          'yunoo.workflow("misspelt", { version: 1, payload: Schema.Struct({}), retries: 2 }, () => Effect.void);\n',
        );
        assert.include(misspelt.problems[0]?.message ?? "", "does not take `retries`");
        const late = yield* definitions.save(
          "late.ts",
          'yunoo.workflow("late", { version: 1, payload: yunoo.Tick, triggers: [yunoo.daily("9am")] }, () => Effect.void);\n',
        );
        assert.include(late.problems[0]?.message ?? "", "24-hour time");
        const banana = yield* definitions.save(
          "banana.ts",
          'yunoo.workflow("banana", { version: 1, payload: yunoo.Tick, triggers: [yunoo.every("banana")] }, () => Effect.void);\n',
        );
        assert.include(banana.problems[0]?.message ?? "", 'Write one such as "5 minutes"');
        const twoHooks = yield* definitions.save(
          "hooks.ts",
          'yunoo.workflow("hooks", { version: 1, payload: yunoo.WebhookRequest, triggers: [yunoo.webhook("in"), yunoo.webhook("in")] }, () => Effect.void);\n',
        );
        assert.include(twoHooks.problems[0]?.message ?? "", 'two hooks named "in"');
        const kept = (yield* definitions.remove("hold.ts")).problems[0];
        assert.include(kept?.message ?? "", "hold@1");
        assert.deepStrictEqual(kept?.neededBy, { workflow: "hold", version: 1, runs: 1 });
        assert.deepStrictEqual(
          (yield* definitions.read).files.map((file) => file.name),
          ["hold.ts"],
        );
        // The same change made outside the app is refused as a whole: the file still reads as the
        // version that runs, until it is put back.
        const told = (wanted: boolean) =>
          Workflows.wholeLists(workflows.watch).pipe(
            Stream.filter((snapshot) => (snapshot.definition?.problem != null) === wanted),
            Stream.runHead,
          );
        yield* writeOutside("hold.ts", greet("hello"));
        yield* told(true);
        assert.deepStrictEqual(
          (yield* definitions.read).files.map((file) => file.workflows),
          [["hold@1"]],
        );
        // Only that file is held back: another file's change still runs, and the held one says why.
        const other =
          'yunoo.workflow("other", { version: 1, payload: Schema.Struct({}) }, () => Effect.void);\n';
        // A file the folder's naming leaves out says so, instead of never running without a word.
        yield* fileSystem.writeFileString(at("my flow.ts"), other);
        assert.deepStrictEqual(yield* definitions.save("other.ts", other), {
          changed: true,
          problems: [],
        });
        yield* workflows.start("other", {}, { idempotencyKey: "o" });
        assert.deepStrictEqual(
          (yield* definitions.read).files.map((file) => [file.name, file.problems.length]),
          [
            ["hold.ts", 1],
            ["other.ts", 0],
          ],
        );
        assert.deepStrictEqual(
          (yield* definitions.read).problems.map((problem) => problem.file),
          ["my flow.ts"],
        );
        yield* fileSystem.remove(at("my flow.ts"));
        assert.deepStrictEqual(yield* definitions.remove("other.ts"), {
          changed: true,
          problems: [],
        });
        yield* writeOutside("hold.ts", hold);
        yield* told(false);
        // A change outside the app that defines a version twice in one file is held back too.
        yield* writeOutside("hold.ts", hold + hold);
        yield* told(true);
        assert.deepStrictEqual(
          (yield* definitions.read).files.map((file) => file.workflows),
          [["hold@1"]],
        );
        yield* writeOutside("hold.ts", hold);
        yield* told(false);
        // Deleted outside the app, it is kept for its run, and no longer said to be there.
        yield* fileSystem.remove(at("hold.ts"));
        yield* Queue.offer(changed, { _tag: "Remove", path: at("hold.ts") });
        assert.deepStrictEqual(Option.getOrThrow(yield* told(true)).workflows, [
          { name: "hold", version: 1, triggers: [], isFileGone: true, hasProblem: true },
        ]);
        yield* writeOutside("hold.ts", hold);
        assert.equal(Option.getOrThrow(yield* told(false)).workflows[0]?.file, "hold.ts");

        // A new file that passes is there from now on, and what it defines can be started.
        const saved = { changed: true, problems: [] };
        assert.deepStrictEqual(yield* definitions.save("greet.ts", greet("hello")), saved);
        assert.equal(yield* fileSystem.readFileString(at("greet.ts")), greet("hello"));

        // A save says which text it was written over. Another one on disk is kept, and shown.
        const elsewhere = greet("from elsewhere");
        yield* fileSystem.writeFileString(at("greet.ts"), elsewhere);
        for (const from of [greet("hello"), ""]) {
          const over = yield* definitions.save("greet.ts", greet("mine"), from);
          assert.isFalse(over.changed);
          assert.equal(over.onDisk, elsewhere);
          assert.equal(yield* fileSystem.readFileString(at("greet.ts")), elsewhere);
        }
        // One deleted meanwhile does not come back unasked.
        const unasked = yield* definitions.save("never.ts", greet("mine", "never"), "its text");
        assert.equal(unasked.onDisk, "");
        assert.isFalse(yield* fileSystem.exists(at("never.ts")));
        assert.deepStrictEqual(
          yield* definitions.save("greet.ts", greet("hello"), elsewhere),
          saved,
        );
        const greeted = yield* workflows.start("greet", {}, { idempotencyKey: "g" });
        const done = yield* workflows.waitFor(greeted.runId, (run) => run.status === "completed");
        assert.equal(done.result, "hello");
        // The run that was waiting came through the reload and can still be let go.
        yield* workflows.signal({ runId: held.runId, wait: "go" }, "go on", { id: "s1" });
        const freed = yield* workflows.waitFor(held.runId, (run) => run.status === "completed");
        assert.equal(freed.result, "go on");

        // Someone breaks a file outside the app: its last good version keeps running, and the
        // other files go on changing.
        const problem = (wanted: boolean) =>
          Workflows.wholeLists(workflows.watch).pipe(
            Stream.filter((snapshot) => (snapshot.definition?.problem != null) === wanted),
            Stream.runHead,
          );
        const files = (snapshot: Option.Option<WorkflowRunsSnapshot>) =>
          Option.getOrThrow(snapshot).workflows.map((each) => [
            each.name,
            each.file,
            each.hasProblem,
          ]);
        yield* writeOutside("greet.ts", "yunoo.workflow(");
        assert.deepStrictEqual(files(yield* problem(true)), [
          ["greet", "greet.ts", true],
          ["hold", "hold.ts", undefined],
        ]);
        const read = yield* definitions.read;
        assert.deepStrictEqual(
          read.files.map((file) => [file.name, file.problems.length]),
          [
            ["greet.ts", 1],
            ["hold.ts", 0],
          ],
        );
        const still = yield* workflows.start("greet", {}, { idempotencyKey: "g2" });
        assert.equal(
          (yield* workflows.waitFor(still.runId, (run) => run.status === "completed")).result,
          "hello",
        );
        // And fixes it, saying something else, this time as the file's one default export.
        yield* writeOutside(
          "greet.ts",
          greet("hi").replace("\nworkflow(", "\nexport default workflow("),
        );
        assert.deepStrictEqual(files(yield* problem(false)), [
          ["greet", "greet.ts", undefined],
          ["hold", "hold.ts", undefined],
        ]);
        const fixed = yield* workflows.start("greet", {}, { idempotencyKey: "g3" });
        assert.equal(
          (yield* workflows.waitFor(fixed.runId, (run) => run.status === "completed")).result,
          "hi",
        );
        // A file taken away takes its workflows with it.
        assert.deepStrictEqual(yield* definitions.remove("greet.ts"), saved);
        const gone = yield* workflows
          .start("greet", {}, { idempotencyKey: "g4" })
          .pipe(Effect.flip);
        assert.equal(gone._tag, "WorkflowNotRegisteredError");
        // With no file left, nothing runs, and the runs that ended can still be read.
        assert.deepStrictEqual(yield* definitions.remove("hold.ts"), saved);
        assert.equal((yield* workflows.get(held.runId)).run.status, "completed");
        assert.includeMembers(
          (yield* workflows.list()).map((run) => run.runId),
          [held.runId, greeted.runId],
        );
      }).pipe(
        Effect.provide(runtime),
        Effect.scoped,
        Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

// Vitest's module runner loads a file its own way; only Node keeps a CommonJS file by its path.
it.live("a file without imports or exports loads again after it changes", () =>
  Effect.gen(function* () {
    const { at, fileSystem } = yield* setup();
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    yield* fileSystem.writeFileString(at("greet.ts"), greet("hi"));
    const twice = `
      import * as NodeFS from "node:fs";
      import * as NodeServices from "@effect/platform-node/NodeServices";
      import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
      import { loadDefinitions } from ${JSON.stringify(new URL("./WorkflowRuntime.ts", import.meta.url).href)};
      const file = process.argv.at(-1);
      const program = Effect.gen(function* () {
        const first = yield* loadDefinitions(file, 1);
        NodeFS.writeFileSync(file, NodeFS.readFileSync(file, "utf8").replace('"hi"', '"hello"'));
        const second = yield* loadDefinitions(file, 2);
        return [first.length, second.length];
      });
      console.log(JSON.stringify(await Effect.runPromise(Effect.provide(program, NodeServices.layer))));
    `;
    const child = yield* spawner.spawn(
      ChildProcess.make(
        process.execPath,
        ["--input-type=module", "--eval", twice, at("greet.ts")],
        { cwd: import.meta.dirname },
      ),
    );
    const [stdout, stderr] = yield* Effect.all(
      [
        child.stdout.pipe(Stream.decodeText(), Stream.mkString),
        child.stderr.pipe(Stream.decodeText(), Stream.mkString),
      ],
      { concurrency: "unbounded" },
    );
    assert.equal(stdout.trim(), "[1,1]", stderr);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

// A helper whose name ends in the file's name is named first in the stack, but is not the file.
it.effect("a load error points at the file's line, not a helper whose name ends the same", () =>
  Effect.gen(function* () {
    const { fileSystem, at, runtime } = yield* setup();
    yield* fileSystem.writeFileString(
      at("_greet.ts"),
      'export const fail = () => {\n  throw new Error("no");\n};\n',
    );
    yield* fileSystem.writeFileString(
      at("greet.ts"),
      'import { fail } from "./_greet.ts";\n\nfail();\n',
    );
    const { files } = yield* Effect.flatMap(
      WorkflowRuntime.WorkflowDefinitions,
      (definitions) => definitions.read,
    ).pipe(Effect.provide(runtime), Effect.scoped);
    assert.deepStrictEqual(
      files
        .find((file) => file.name === "greet.ts")
        ?.problems.map((problem) => [problem.file, problem.line]),
      [["greet.ts", 3]],
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

/** Longer than what is kept of a reason, which then ends inside the secret it quotes. */
const planted = `planted-${"9f27c1d4".repeat(150)}`;
const quoting = `${"x".repeat(1_300)} ${planted} and on`;
const knowsPlanted = Effect.provideService(KnownSecrets.KnownSecrets, {
  mask: Effect.succeed(KnownSecrets.maskOf(secretMask([planted]))),
});
const assertWithheld = (text: string | null | undefined) => {
  assert.include(text ?? "", WITHHELD);
  assert.notInclude(text ?? "", "planted-");
  assert.notInclude(text ?? "", "9f27c1d4");
};

it.effect("why a file is not loaded, written or deleted is said without its secrets", () =>
  Effect.gen(function* () {
    let refused: "draft" | "file" | "removal" | undefined;
    const denied = (method: string, path: string) =>
      Effect.fail(
        PlatformError.systemError({
          _tag: "PermissionDenied",
          module: "FileSystem",
          method,
          pathOrDescriptor: path,
          description: quoting,
        }),
      );
    const { fileSystem, at, made } = yield* setup((fileSystem) => ({
      ...fileSystem,
      writeFileString: (path, ...rest) =>
        refused === (path.includes(".check-") ? "draft" : "file")
          ? denied("writeFileString", path)
          : fileSystem.writeFileString(path, ...rest),
      remove: (path, ...rest) =>
        refused === "removal" && !path.includes(".check-")
          ? denied("remove", path)
          : fileSystem.remove(path, ...rest),
    }));
    yield* fileSystem.writeFileString(
      at("breaks.ts"),
      `throw new Error(${JSON.stringify(quoting)});\n`,
    );
    yield* Effect.gen(function* () {
      const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
      const read = yield* definitions.read;
      const breaks = read.files.find((file) => file.name === "breaks.ts");
      assertWithheld(breaks?.problems[0]?.message);
      assertWithheld(read.problem);
      for (const at of ["draft", "file", "removal"] as const) {
        refused = at;
        const answer = yield* at === "removal"
          ? definitions.remove("breaks.ts")
          : definitions.save("greet.ts", greet("hello"));
        assert.isFalse(answer.changed);
        assertWithheld(answer.problems[0]?.message);
      }
    }).pipe(Effect.provide(Layer.effectContext(knowsPlanted(made))), Effect.scoped);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("why no engine starts is said without its secrets", () =>
  Effect.gen(function* () {
    const { made } = yield* setup(undefined, () =>
      Layer.effect(Workflows.Workflows, Effect.die(new Error(quoting))),
    );
    yield* Effect.gen(function* () {
      const { problem } = yield* Effect.flatMap(
        WorkflowRuntime.WorkflowDefinitions,
        (definitions) => definitions.read,
      );
      assert.include(problem ?? "", "The workflow engine did not start");
      assertWithheld(problem);
    }).pipe(Effect.provide(Layer.effectContext(knowsPlanted(made))), Effect.scoped);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a definition without a payload is reported and keeps the other files' workflows", () =>
  Effect.gen(function* () {
    const { fileSystem, at, runtime } = yield* setup();
    yield* fileSystem.writeFileString(
      at("nopayload.ts"),
      'yunoo.workflow("nopayload", { version: 1 }, () => Effect.succeed("hi"));\n',
    );
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const started = yield* workflows
        .start("hold", {}, { idempotencyKey: "h" })
        .pipe(Effect.mapError(String), Effect.exit);
      assert.isTrue(Exit.isSuccess(started), String(started));
      const { files } = yield* Effect.flatMap(
        WorkflowRuntime.WorkflowDefinitions,
        (definitions) => definitions.read,
      );
      assert.include(
        files
          .find((file) => file.name === "nopayload.ts")
          ?.problems.map((problem) => problem.message)
          .join("\n") ?? "",
        "payload",
      );
    }).pipe(Effect.provide(runtime), Effect.scoped);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

// Node keeps an imported module by its address, so a helper the file imports must load again too.
it.live("a file loads again with the current version of the helpers it imports", () =>
  Effect.gen(function* () {
    const { at, fileSystem } = yield* setup();
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    yield* fileSystem.writeFileString(at("_helpers.ts"), 'export const x = "old";\n');
    yield* fileSystem.writeFileString(
      at("demo.ts"),
      'import { x } from "./_helpers.ts";\nyunoo.workflow("demo", { version: 1, payload: Schema.Struct({}), returns: Schema.String }, () => Effect.succeed(x));\n',
    );
    const twice = `
      import * as NodeFS from "node:fs";
      import * as NodePath from "node:path";
      import * as NodeServices from "@effect/platform-node/NodeServices";
      import * as Effect from "effect/Effect";
      import { loadDefinitions } from ${JSON.stringify(new URL("./WorkflowRuntime.ts", import.meta.url).href)};
      const file = process.argv.at(-1);
      const helpers = NodePath.join(NodePath.dirname(file), "_helpers.ts");
      const program = Effect.gen(function* () {
        const first = yield* loadDefinitions(file, 1);
        NodeFS.writeFileSync(helpers, 'export const x = "new";\\nexport const y = "added";\\n');
        NodeFS.writeFileSync(file, NodeFS.readFileSync(file, "utf8").replace("{ x }", "{ x, y }").replace("version: 1", "version: 2"));
        const second = yield* loadDefinitions(file, 2).pipe(
          Effect.map((loaded) => loaded.map((definition) => definition.version)),
          Effect.catchCause((cause) => Effect.succeed(String(cause))),
        );
        return [first.map((definition) => definition.version), second];
      });
      console.log(JSON.stringify(await Effect.runPromise(Effect.provide(program, NodeServices.layer))));
    `;
    const child = yield* spawner.spawn(
      ChildProcess.make(process.execPath, ["--input-type=module", "--eval", twice, at("demo.ts")], {
        cwd: import.meta.dirname,
      }),
    );
    const [stdout, stderr] = yield* Effect.all(
      [
        child.stdout.pipe(Stream.decodeText(), Stream.mkString),
        child.stderr.pipe(Stream.decodeText(), Stream.mkString),
      ],
      { concurrency: "unbounded" },
    );
    assert.equal(stdout.trim(), "[[1],[2]]", stderr);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a change held back by a run goes in once that run ends, with no further edit", () =>
  Effect.gen(function* () {
    // The folder's changes are told by hand, so the test does not hang on a watcher starting.
    const changed = yield* Queue.unbounded<FileSystem.WatchEvent>();
    const { fileSystem, at, runtime } = yield* setup((fileSystem) => ({
      ...fileSystem,
      watch: () => Stream.fromQueue(changed),
    }));
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
      const held = yield* workflows.start("hold", {}, { idempotencyKey: "h" });
      yield* workflows.waitFor(held.runId, (run) => run.status === "waiting");
      const problem = (wanted: boolean) =>
        Workflows.wholeLists(workflows.watch).pipe(
          Stream.filter((snapshot) => (snapshot.definition?.problem != null) === wanted),
          Stream.runHead,
        );
      yield* fileSystem.writeFileString(at("hold.ts"), greet("hello"));
      yield* Queue.offer(changed, { _tag: "Update", path: at("hold.ts") });
      yield* problem(true);
      yield* workflows.signal({ runId: held.runId, wait: "go" }, "go on", { id: "s1" });
      yield* workflows.waitFor(held.runId, (run) => run.status === "completed");
      // Nothing is told of the folder now: the held change goes in on its own.
      yield* problem(false);
      assert.deepStrictEqual(
        (yield* definitions.read).files.map((file) => file.workflows),
        [["greet@1"]],
      );
    }).pipe(
      Effect.provide(runtime),
      Effect.scoped,
      Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a watcher follows on when definitions beside the files change", () =>
  Effect.gen(function* () {
    const changes = yield* Queue.unbounded<void>();
    let turnedOn = false;
    const { runtime } = yield* setup(undefined, undefined, undefined, undefined, {
      files: true,
      definitions: (files) =>
        Effect.sync(() => (turnedOn ? files().map((file) => ({ ...file, name: "beside" })) : [])),
      owns: (workflow) => workflow === "beside",
      changes: Stream.fromQueue(changes),
    });
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const started = yield* Deferred.make<void>();
      const seen = yield* Workflows.wholeLists(workflows.watch).pipe(
        Stream.tap(() => Deferred.succeed(started, undefined)),
        Stream.filter((snapshot) => snapshot.runs.some((run) => run.workflow === "beside")),
        Stream.runHead,
        Effect.forkScoped,
      );
      yield* Deferred.await(started);
      turnedOn = true;
      yield* Queue.offer(changes, undefined);
      yield* workflows
        .start("beside", {}, { idempotencyKey: "b" })
        .pipe(Effect.retry(Schedule.spaced("1 second")));
      assert.isTrue(Option.isSome(yield* Fiber.join(seen)));
    }).pipe(
      Effect.provide(runtime),
      Effect.scoped,
      Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

const waitsForWord = (version: number) =>
  workflow("beside", { version, payload: Schema.Struct({}), returns: Schema.String }, () =>
    Effect.map(wait("go", { returns: Schema.String }), (said) =>
      Option.getOrElse(said, () => "nobody"),
    ),
  );

/**
 * Definitions beside the files, as automations give theirs: the version published last, and every
 * one a stored run still needs. `reading` is called once the list is read, before it is taken.
 * `reads` counts these readings: one at start-up and one a publication, unless a run was left
 * behind and the check that looks for such runs had to take its version in.
 */
const published = Effect.fn("published")(function* (options: {
  readonly made?: (version: number) => WorkflowDefinition | WorkflowRuntime.UnsoundDefinition;
  readonly reading?: Effect.Effect<void, AutomationStorageError>;
  readonly files?: boolean;
  readonly store?: typeof WorkflowStore.layer;
  readonly engine?: (
    definitions: ReadonlyArray<WorkflowDefinition>,
  ) => Layer.Layer<Workflows.Workflows>;
}) {
  const changes = yield* Queue.unbounded<void>();
  const latest = { version: 1 };
  const reads = { count: 0 };
  let stored: Effect.Effect<ReadonlyArray<number>> = Effect.succeed([]);
  const { database, runtime } = yield* setup(
    undefined,
    options.engine,
    undefined,
    options.store,
    {
      files: options.files ?? false,
      definitions: () =>
        Effect.map(stored, (needed) =>
          [...new Set([latest.version, ...needed])].map(options.made ?? waitsForWord),
        ).pipe(
          Effect.tap(() => {
            reads.count += 1;
            return options.reading ?? Effect.void;
          }),
        ),
      owns: (name) => name === "beside",
      changes: Stream.fromQueue(changes),
    },
    true,
  );
  const sql = Context.get(yield* Layer.build(database), SqlClient.SqlClient);
  stored = sql<{ readonly version: number }>`
    SELECT DISTINCT version FROM workflow_runs WHERE ended_at IS NULL
  `.pipe(
    Effect.map((rows) => rows.map((row) => Number(row.version))),
    Effect.orDie,
  );
  const publish = (version: number) =>
    Effect.suspend(() => {
      latest.version = version;
      return Queue.offer(changes, undefined);
    });
  return { publish, reads, runtime, stored };
});

/**
 * Closed, the clock of `ticking` stands still. Writes are real and take no time on it, so a test
 * where a limit runs during a write closes it: the limit would pass before a slow write ends.
 */
const clockRuns = Latch.makeUnsafe(true);
const ticking = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.raceFirst(Effect.forever(clockRuns.whenOpen(TestClock.adjust("1 second")))),
    Effect.ensuring(clockRuns.open),
  );

/** Says "go on" to the one run there is, and waits until it is over. */
const seeThrough = Effect.fn("seeThrough")(function* (key: string) {
  const workflows = yield* Workflows.Workflows;
  const run = (yield* workflows.list())[0];
  if (run === undefined) return "not stored";
  yield* workflows.signal({ runId: run.runId, wait: "go" }, "go on", { id: key });
  return yield* workflows
    .waitFor(run.runId, (at) => at.status === "completed")
    .pipe(
      Effect.as("completed"),
      Effect.timeoutOrElse({ duration: "5 minutes", orElse: () => Effect.succeed("left behind") }),
    );
});

/** Keeps a reading of the definitions from ending, once `hold` ran and until `release` does. */
const holding = Effect.gen(function* () {
  const read = yield* Deferred.make<void>();
  const taken = yield* Deferred.make<void>();
  let held = false;
  return {
    hold: Effect.sync(() => {
      held = true;
    }),
    reached: Deferred.await(read),
    reading: Effect.suspend(() =>
      held ? Effect.andThen(Deferred.succeed(read, undefined), Deferred.await(taken)) : Effect.void,
    ),
    release: Effect.suspend(() => {
      held = false;
      return Deferred.succeed(taken, undefined);
    }),
  };
});

it.effect("leaves no run behind that starts while its version is being replaced", () =>
  Effect.gen(function* () {
    const { hold, reached, reading, release } = yield* holding;
    const { publish, reads, runtime, stored } = yield* published({ reading });
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      yield* hold;
      yield* publish(2);
      yield* reached;
      const start = yield* workflows
        .start("beside", {}, { idempotencyKey: "during", version: 1 })
        .pipe(Effect.result, Effect.forkScoped);
      yield* Effect.timeoutOption(Fiber.await(start), "1 minute");
      yield* release;
      // Turned down, it stored nothing, and who started it knows.
      if ((yield* Fiber.join(start))._tag === "Failure") {
        assert.deepStrictEqual(yield* stored, []);
        yield* workflows
          .start("beside", {}, { idempotencyKey: "during", version: 2 })
          .pipe(Effect.retry(Schedule.spaced("1 second")));
      }
      assert.strictEqual(yield* seeThrough("during"), "completed");
      assert.strictEqual(reads.count, 2);
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

/** Reading the definitions beside the files fails for as long as `now` is true. */
const unreadable = Effect.fn("unreadable")(function* (now: boolean) {
  const failing = { now };
  const tried = yield* Deferred.make<void>();
  const reading = Effect.suspend(() =>
    failing.now
      ? Effect.andThen(
          Deferred.succeed(tried, undefined),
          Effect.fail(new AutomationStorageError({ operation: "read", cause: "no such table" })),
        )
      : Effect.void,
  );
  return { failing, tried, reading };
});

/** Whether a run of this workflow can start within a minute. */
const starts = Effect.fn("starts")(function* (name: string, version: number) {
  const workflows = yield* Workflows.Workflows;
  return yield* workflows
    .start(name, {}, { idempotencyKey: `${name}@${version}`, version })
    .pipe(
      Effect.retry(Schedule.spaced("1 second")),
      Effect.as(true),
      Effect.timeoutOrElse({ duration: "1 minute", orElse: () => Effect.succeed(false) }),
    );
});

it.effect("keeps the versions that ran when the new ones cannot be read, then takes them in", () =>
  Effect.gen(function* () {
    const { failing, reading, tried } = yield* unreadable(false);
    const { publish, runtime } = yield* published({ reading });
    yield* Effect.gen(function* () {
      yield* Workflows.Workflows;
      failing.now = true;
      yield* publish(2);
      yield* Deferred.await(tried);
      assert.isTrue(yield* starts("beside", 1), "what ran before is gone");
      failing.now = false;
      assert.isTrue(yield* starts("beside", 2), "the new version was never taken in");
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("runs the files at start-up when the definitions beside them cannot be read", () =>
  Effect.gen(function* () {
    const { failing, reading } = yield* unreadable(true);
    const { runtime } = yield* published({ reading, files: true });
    yield* Effect.gen(function* () {
      assert.isTrue(yield* starts("hold", 1), "the files do not run");
      failing.now = false;
      assert.isTrue(yield* starts("beside", 1), "the others were never taken in");
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("stops while its engine is being replaced, and its run goes on at the next start", () =>
  Effect.gen(function* () {
    const { hold, reached, reading, release } = yield* holding;
    const { publish, runtime } = yield* published({ reading });
    const server = yield* Scope.make();
    yield* Effect.gen(function* () {
      const workflows = Context.get(
        yield* Layer.buildWithScope(runtime, server),
        Workflows.Workflows,
      );
      yield* workflows.start("beside", {}, { idempotencyKey: "kept", version: 1 });
      yield* hold;
      yield* publish(2);
      yield* reached;
      const stopping = yield* Scope.close(server, Exit.void).pipe(Effect.forkDetach);
      yield* Effect.sleep("1 second");
      yield* release;
      const stopped = yield* Fiber.await(stopping).pipe(Effect.timeoutOption("1 minute"));
      assert.isTrue(Option.isSome(stopped), "it did not stop");
    }).pipe(ticking);
    assert.strictEqual(
      yield* seeThrough("kept").pipe(Effect.provide(runtime), Effect.scoped, ticking),
      "completed",
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

/** A store that does `before` ahead of storing the first run, and `after` once it is stored. */
const slowStore = (before: Effect.Effect<void>, after: Effect.Effect<void> = Effect.void) => {
  let first = true;
  return Layer.effect(
    WorkflowStore.WorkflowStore,
    Effect.map(WorkflowStore.WorkflowStore, (store) => ({
      ...store,
      runStarted: (...input: Parameters<typeof store.runStarted>) =>
        Effect.suspend(() => {
          if (!first) return store.runStarted(...input);
          first = false;
          return before.pipe(
            Effect.andThen(store.runStarted(...input)),
            Effect.tap(() => after),
          );
        }),
    })),
  ).pipe(Layer.provide(WorkflowStore.layer));
};

it.effect.each([
  {
    title: "goes on with a run stored just after its version was replaced",
    lateBy: "2 seconds",
  },
  {
    title: "goes on with a run stored long after its version was replaced",
    lateBy: "30 seconds",
  },
] as const)("$title", ({ lateBy }) =>
  Effect.gen(function* () {
    const starting = yield* Deferred.make<void>();
    const { publish, reads, runtime } = yield* published({
      store: slowStore(
        Deferred.succeed(starting, undefined).pipe(
          Effect.andThen(Effect.sleep(lateBy)),
          Effect.andThen(clockRuns.close),
        ),
      ),
    });
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const start = yield* workflows
        .start("beside", {}, { idempotencyKey: "late", version: 1 })
        .pipe(Effect.exit, Effect.forkScoped);
      yield* Deferred.await(starting);
      yield* publish(2);
      yield* Fiber.join(start);
      yield* clockRuns.open;
      assert.strictEqual(yield* seeThrough("late"), "completed");
      // Its version stayed for it: the definitions are not read again to find it.
      assert.strictEqual(reads.count, 2);
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect(
  "a call stored once its engine is gone, then sent again, makes one run that goes on",
  () =>
    Effect.gen(function* () {
      const storing = yield* Deferred.make<void>();
      const { publish, runtime, stored } = yield* published({
        made: (version) =>
          workflow(
            "beside",
            { version, payload: WebhookRequest, returns: Schema.String, triggers: [webhook("in")] },
            () =>
              Effect.map(wait("go", { returns: Schema.String }), (said) =>
                Option.getOrElse(said, () => "nobody"),
              ),
          ),
        // Far longer than a reload waits for the starts under way.
        store: slowStore(
          Deferred.succeed(storing, undefined).pipe(
            Effect.andThen(Effect.sleep("30 seconds")),
            Effect.andThen(clockRuns.close),
          ),
        ),
      });
      yield* Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const path = (yield* workflows.hooks)[0]?.path.split("/") ?? [];
        const deliver = workflows.deliver({
          hookId: decodeURIComponent(path[3] ?? ""),
          token: path[4] ?? "",
          request: { method: "POST", headers: { "webhook-id": "one" }, query: "", body: "hello" },
        });
        const call = yield* Effect.forkChild(deliver);
        yield* Deferred.await(storing);
        yield* publish(2);
        // Its engine went away under it, so the sender may not hear that the run is stored.
        yield* Fiber.await(call);
        yield* clockRuns.open;
        const again = Option.getOrThrow(yield* deliver);
        const runs = yield* workflows.list();
        assert.deepStrictEqual(
          runs.map(({ runId }) => runId),
          [again.runId],
        );
        assert.deepStrictEqual(yield* stored, [1]);
        assert.strictEqual(yield* seeThrough("called"), "completed");
      }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

/** The hook of `beside`, called with nothing that names the delivery. */
const calledPlainly = Effect.gen(function* () {
  const workflows = yield* Workflows.Workflows;
  const path = (yield* workflows.hooks)[0]?.path.split("/") ?? [];
  return workflows.deliver({
    hookId: decodeURIComponent(path[3] ?? ""),
    token: path[4] ?? "",
    request: { method: "POST", headers: {}, query: "", body: "hello" },
  });
});
const startsOnCalls = (version: number) =>
  workflow(
    "beside",
    { version, payload: WebhookRequest, returns: Schema.String, triggers: [webhook("in")] },
    () =>
      Effect.map(wait("go", { returns: Schema.String }), (said) =>
        Option.getOrElse(said, () => "nobody"),
      ),
  );

// A reload waits five seconds for the starts under way, then its engine goes.
it.effect.each([
  { title: "just after its engine went", before: "5500 millis", after: "0 millis" },
  { title: "long after its engine went", before: "30 seconds", after: "0 millis" },
  {
    title: "before its engine went, which it had not reached",
    before: "0 millis",
    after: "30 seconds",
  },
] as const)("accepts a call without an id whose run is stored $title", ({ before, after }) =>
  Effect.gen(function* () {
    const storing = yield* Deferred.make<void>();
    const { publish, runtime, stored } = yield* published({
      made: startsOnCalls,
      store: slowStore(
        Deferred.succeed(storing, undefined).pipe(Effect.andThen(Effect.sleep(before))),
        Effect.andThen(Effect.sleep(after), clockRuns.close),
      ),
    });
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const deliver = yield* calledPlainly;
      // As a request asks: nothing else interrupts it.
      const call = yield* Effect.forkChild(Effect.uninterruptible(deliver));
      yield* Deferred.await(storing);
      yield* publish(2);
      const told = yield* Fiber.await(call);
      yield* clockRuns.open;
      assert.isTrue(Exit.isSuccess(told), "its sender was told to send it again");
      const { runId } = Option.getOrThrow(yield* told);
      assert.deepStrictEqual(
        (yield* workflows.list()).map((run) => run.runId),
        [runId],
      );
      assert.deepStrictEqual(yield* stored, [1]);
      assert.strictEqual(yield* seeThrough("called"), "completed");
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect(
  "turns away a call cut short before its run is stored, and sent again makes one run",
  () =>
    Effect.gen(function* () {
      const storing = yield* Deferred.make<void>();
      const { publish, runtime, stored } = yield* published({
        made: startsOnCalls,
        store: slowStore(
          Deferred.succeed(storing, undefined).pipe(
            Effect.andThen(Effect.sleep("30 seconds")),
            Effect.andThen(Effect.interrupt),
          ),
        ),
      });
      yield* Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const deliver = yield* calledPlainly;
        const call = yield* Effect.forkChild(Effect.uninterruptible(deliver));
        yield* Deferred.await(storing);
        yield* publish(2);
        const told = yield* Effect.flip(Fiber.join(call));
        assert.strictEqual(told._tag, "WorkflowsStoppingError");
        assert.deepStrictEqual(yield* stored, []);
        const { runId } = Option.getOrThrow(yield* deliver);
        assert.deepStrictEqual(
          (yield* workflows.list()).map((run) => run.runId),
          [runId],
        );
        assert.strictEqual(yield* seeThrough("called"), "completed");
      }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("does not say a call is accepted when whether its run is stored cannot be read", () =>
  Effect.gen(function* () {
    let cut = false;
    const store = Layer.effect(
      WorkflowStore.WorkflowStore,
      Effect.map(WorkflowStore.WorkflowStore, (real) => ({
        ...real,
        runStarted: (...input: Parameters<typeof real.runStarted>) =>
          real
            .runStarted(...input)
            .pipe(
              Effect.andThen(Effect.sync(() => (cut = true))),
              Effect.andThen(Effect.interrupt),
            ),
        runByKey: (...input: Parameters<typeof real.runByKey>) =>
          Effect.suspend(() =>
            cut ? Effect.die(new Error("disk I/O error")) : real.runByKey(...input),
          ),
      })),
    ).pipe(Layer.provide(WorkflowStore.layer));
    const { runtime } = yield* published({ made: startsOnCalls, store });
    yield* Effect.gen(function* () {
      const told = yield* Effect.flip(yield* calledPlainly);
      assert.strictEqual(told._tag, "WorkflowsStoppingError");
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("keeps the version of a start that came during a change when another follows", () =>
  Effect.gen(function* () {
    const { hold, reached, reading, release } = yield* holding;
    const { publish, reads, runtime } = yield* published({
      reading,
      // The start takes two seconds, and is over only after the first change.
      store: slowStore(
        clockRuns.open.pipe(
          Effect.andThen(Effect.sleep("2 seconds")),
          Effect.andThen(clockRuns.close),
        ),
      ),
    });
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      yield* hold;
      yield* publish(2);
      yield* reached;
      const start = yield* workflows
        .start("beside", {}, { idempotencyKey: "between", version: 1 })
        .pipe(Effect.exit, Effect.forkScoped);
      yield* Effect.sleep("1 second");
      yield* publish(3);
      yield* release;
      assert.isTrue(Exit.isSuccess(yield* Fiber.join(start)));
      yield* clockRuns.open;
      assert.strictEqual(yield* seeThrough("between"), "completed");
      assert.strictEqual(reads.count, 3);
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("takes a run stored before the server stopped, on a version replaced since", () =>
  Effect.gen(function* () {
    const { publish, runtime, stored } = yield* published({
      store: slowStore(Effect.void, Effect.die(new Error("The server stopped."))),
    });
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      yield* workflows.start("beside", {}, { idempotencyKey: "cut", version: 1 }).pipe(Effect.exit);
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
    assert.deepStrictEqual(yield* stored, [1]);
    yield* publish(2);
    assert.strictEqual(
      yield* seeThrough("cut").pipe(Effect.provide(runtime), Effect.scoped, ticking),
      "completed",
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("lets a start through while one publication follows another", () =>
  Effect.gen(function* () {
    let again: Effect.Effect<boolean> = Effect.succeed(false);
    let builds = 0;
    const { publish, runtime } = yield* published({
      reading: Effect.suspend(() => Effect.asVoid(again)),
      engine: () =>
        Layer.effect(
          Workflows.Workflows,
          Effect.sync(() => {
            builds += 1;
            return Workflows.Workflows.of({
              ...Workflows.disabled,
              start: () => Effect.succeed({ runId: "started" }),
            });
          }),
        ),
    });
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      again = publish(2);
      yield* again;
      yield* Effect.sleep("1 second");
      const before = builds;
      yield* workflows.start("beside", {}, { idempotencyKey: "in turn" });
      assert.isAtMost(builds - before, 3);
    }).pipe(
      Effect.ensuring(Effect.sync(() => (again = Effect.succeed(false)))),
      Effect.provide(runtime),
      Effect.scoped,
      ticking,
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("turns a start down when the next engine is long to come, and takes the ones after", () =>
  Effect.gen(function* () {
    const building = yield* Deferred.make<void>();
    const up = yield* Deferred.make<void>();
    let builds = 0;
    const { publish, runtime } = yield* published({
      engine: () =>
        Layer.effect(
          Workflows.Workflows,
          Effect.gen(function* () {
            if (++builds > 1) {
              yield* Deferred.succeed(building, undefined);
              yield* Deferred.await(up);
            }
            return Workflows.Workflows.of({
              ...Workflows.disabled,
              start: () => Effect.succeed({ runId: "started" }),
            });
          }),
        ),
    });
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const start = workflows.start("beside", {}, { idempotencyKey: "waits" });
      yield* publish(2);
      yield* Deferred.await(building);
      const from = yield* Clock.currentTimeMillis;
      for (const _ of [1, 2, 3]) {
        const refused = yield* Effect.flip(start.pipe(Effect.timeout("20 seconds")));
        assert.include(refused.message, "still starting");
      }
      assert.isAtMost((yield* Clock.currentTimeMillis) - from, 9_000);
      yield* Deferred.succeed(up, undefined);
      assert.deepStrictEqual(yield* start.pipe(Effect.retry(Schedule.spaced("1 second"))), {
        runId: "started",
      });
    }).pipe(
      Effect.ensuring(Deferred.succeed(up, undefined)),
      Effect.provide(runtime),
      Effect.scoped,
      ticking,
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a server that stops turns away in time what waits for an engine that is replaced", () =>
  Effect.gen(function* () {
    const building = yield* Deferred.make<void>();
    const up = yield* Deferred.make<void>();
    const stop = makeServerStop();
    let builds = 0;
    const { publish, runtime } = yield* published({
      engine: () =>
        Layer.effect(
          Workflows.Workflows,
          Effect.gen(function* () {
            if (++builds > 1) {
              yield* Deferred.succeed(building, undefined);
              yield* Deferred.await(up);
            }
            return Workflows.disabled;
          }),
        ),
    });
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const deliver = workflows.deliver({
        hookId: "wf-beside.in",
        token: "token",
        request: { method: "POST", headers: {}, query: "", body: "" },
      });
      assert.isTrue(Option.isNone(yield* deliver));
      // From here on, or a slow machine would see the eight seconds of a start pass meanwhile.
      yield* clockRuns.close;
      yield* publish(2);
      yield* Deferred.await(building);
      // As a request asks: nothing interrupts it.
      const start = workflows.start("beside", {}, { idempotencyKey: "waits" });
      const waiting = yield* Effect.forEach(
        [Effect.asVoid(start), Effect.asVoid(deliver)],
        (asked) => Effect.flip(asked).pipe(Effect.uninterruptible, Effect.forkChild),
      );
      yield* TestClock.adjust("3 seconds");
      assert.deepStrictEqual(
        waiting.map((fiber) => fiber.pollUnsafe()),
        [undefined, undefined],
      );
      yield* stop.ask;
      yield* TestClock.adjust("1 second");
      const refused = yield* Effect.forEach(waiting, Fiber.join);
      assert.deepStrictEqual(
        refused.map((error) => error._tag),
        ["WorkflowInputError", "WorkflowsStoppingError"],
      );
      yield* Deferred.succeed(up, undefined);
      yield* clockRuns.open;
      yield* workflows.unfinished.pipe(Effect.ignore);
      // Up again, it still takes no delivery: nothing of it would be known to be stored in time.
      assert.strictEqual((yield* Effect.flip(deliver))._tag, "WorkflowsStoppingError");
    }).pipe(
      Effect.ensuring(Effect.andThen(clockRuns.open, Deferred.succeed(up, undefined))),
      Effect.provide(runtime),
      Effect.scoped,
      ticking,
      Effect.provideService(ServerStop, stop),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a call an engine has is stored before the definitions are read again", () =>
  Effect.gen(function* () {
    const storing = yield* Deferred.make<void>();
    const store = yield* Deferred.make<void>();
    const order: Array<string> = [];
    let builds = 0;
    const { publish, runtime } = yield* published({
      reading: Effect.sync(() => void order.push("read")),
      engine: () =>
        Layer.effect(
          Workflows.Workflows,
          Effect.sync(() => {
            const first = ++builds === 1;
            return Workflows.Workflows.of({
              ...Workflows.disabled,
              deliver: () =>
                first
                  ? Deferred.succeed(storing, undefined).pipe(
                      Effect.andThen(Deferred.await(store)),
                      Effect.andThen(Effect.sync(() => order.push("stored"))),
                      Effect.as(Option.some({ runId: "run" })),
                    )
                  : Effect.succeedNone,
            });
          }),
        ),
    });
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const deliver = workflows.deliver({
        hookId: "wf-beside.in",
        token: "token",
        request: { method: "POST", headers: {}, query: "", body: "" },
      });
      yield* workflows.unfinished.pipe(Effect.ignore);
      yield* clockRuns.close;
      const call = yield* Effect.forkChild(deliver);
      yield* Deferred.await(storing);
      yield* publish(2);
      // The call that comes next waits for what replaces the engine, which no longer has the hook.
      yield* TestClock.adjust("2 seconds");
      const next = yield* Effect.forkChild(deliver);
      yield* TestClock.adjust("2 seconds");
      yield* Deferred.succeed(store, undefined);
      yield* clockRuns.open;
      assert.isTrue(Option.isSome(yield* Fiber.join(call)));
      yield* Fiber.join(next);
      assert.isTrue(Option.isNone(yield* deliver));
      assert.deepStrictEqual(order.slice(0, 3), ["read", "stored", "read"]);
    }).pipe(
      Effect.ensuring(Effect.andThen(clockRuns.open, Deferred.succeed(store, undefined))),
      Effect.provide(runtime),
      Effect.scoped,
      ticking,
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each(["replaced", "turned on"] as const)(
  "a sender that hangs up while the engine is %s starts nothing, and starts one run again",
  (how) =>
    Effect.gen(function* () {
      const building = yield* Deferred.make<void>();
      const up = yield* Deferred.make<void>();
      const storing = yield* Deferred.make<void>();
      const store = yield* Deferred.make<void>();
      const stored: Array<string> = [];
      let builds = 0;
      const engine = () =>
        Layer.effect(
          Workflows.Workflows,
          Effect.gen(function* () {
            if (++builds > 1 || how === "turned on") {
              yield* Deferred.succeed(building, undefined);
              yield* Deferred.await(up);
            }
            return Workflows.Workflows.of({
              ...Workflows.disabled,
              deliver: ({ request }) =>
                Effect.gen(function* () {
                  if (request.body === "slow") {
                    yield* Deferred.succeed(storing, undefined);
                    yield* Deferred.await(store);
                  }
                  stored.push(request.body);
                  return Option.some({ runId: `run-${stored.length}` });
                }),
            });
          }),
        );
      const hangsUp = Effect.fnUntraced(function* (
        workflows: Workflows.Workflows["Service"],
        replace: Effect.Effect<void, never, Scope.Scope>,
      ) {
        // As a request asks: nothing else interrupts it.
        const sent = (body: string) =>
          workflows
            .deliver({
              hookId: "wf-beside.in",
              token: "token",
              request: { method: "POST", headers: {}, query: "", body },
            })
            .pipe(Effect.uninterruptible);
        const hangUp = (waiting: Fiber.Fiber<unknown, unknown>) =>
          Effect.forkChild(Fiber.interrupt(waiting), { startImmediately: true });
        yield* clockRuns.close;
        yield* replace;
        yield* Deferred.await(building);
        const waiting = yield* Effect.forkChild(sent("again"));
        yield* TestClock.adjust("10 seconds");
        assert.isUndefined(waiting.pollUnsafe());
        const gone = yield* hangUp(waiting);
        yield* Deferred.succeed(up, undefined);
        yield* clockRuns.open;
        yield* Fiber.join(gone);
        assert.deepStrictEqual(stored, []);
        yield* sent("again");
        assert.deepStrictEqual(stored, ["again"]);
        // Once an engine has it, it goes to its end.
        const slow = yield* Effect.forkChild(sent("slow"));
        yield* Deferred.await(storing);
        const late = yield* hangUp(slow);
        yield* Deferred.succeed(store, undefined);
        yield* Fiber.join(late);
        assert.deepStrictEqual(stored, ["again", "slow"]);
      });
      if (how === "replaced") {
        const { publish, runtime } = yield* published({ engine });
        yield* Effect.flatMap(Workflows.Workflows, (workflows) =>
          hangsUp(workflows, publish(2)),
        ).pipe(Effect.provide(runtime), Effect.scoped, ticking);
        return;
      }
      const { made, directory } = yield* setup(undefined, engine);
      yield* Effect.gen(function* () {
        const { turn, context } = yield* WorkflowRuntime.gate(made, directory);
        yield* hangsUp(
          Context.get(context, Workflows.Workflows),
          Effect.asVoid(Effect.forkScoped(turn(true))),
        );
      }).pipe(Effect.scoped, ticking);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

// A rescan loads a file again only when it or a helper it imports changed, so a load that fails
// on a missing helper must count that helper as imported for its creation to be seen.
it.live("a load that cannot find a helper counts it among the files it imports", () =>
  Effect.gen(function* () {
    const { at, fileSystem } = yield* setup();
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    yield* fileSystem.writeFileString(
      at("demo.ts"),
      'import { value } from "./helpers/value.ts";\nyunoo.workflow("demo", { version: 1, payload: Schema.Struct({}), returns: Schema.String }, () => Effect.succeed(value));\n',
    );
    const twice = `
      import * as NodeFS from "node:fs";
      import * as NodePath from "node:path";
      import * as NodeServices from "@effect/platform-node/NodeServices";
      import * as Effect from "effect/Effect";
      import { loadDefinitions } from ${JSON.stringify(new URL("./WorkflowRuntime.ts", import.meta.url).href)};
      const file = process.argv.at(-1);
      const helpers = NodePath.join(NodePath.dirname(file), "helpers");
      const program = Effect.gen(function* () {
        const missing = new Set();
        const failed = yield* loadDefinitions(file, 1, missing).pipe(Effect.flip);
        NodeFS.mkdirSync(helpers);
        NodeFS.writeFileSync(NodePath.join(helpers, "value.ts"), 'export const value = "ready";\\n');
        const found = new Set();
        const loaded = yield* loadDefinitions(file, 2, found);
        return [
          failed._tag,
          [...missing].map((path) => NodePath.relative(NodePath.dirname(file), path)),
          [...found].map((path) => NodePath.relative(NodePath.dirname(file), path)),
          loaded.length,
        ];
      });
      console.log(JSON.stringify(await Effect.runPromise(Effect.provide(program, NodeServices.layer))));
    `;
    const child = yield* spawner.spawn(
      ChildProcess.make(process.execPath, ["--input-type=module", "--eval", twice, at("demo.ts")], {
        cwd: import.meta.dirname,
      }),
    );
    const [stdout, stderr] = yield* Effect.all(
      [
        child.stdout.pipe(Stream.decodeText(), Stream.mkString),
        child.stderr.pipe(Stream.decodeText(), Stream.mkString),
      ],
      { concurrency: "unbounded" },
    );
    assert.equal(
      stdout.trim(),
      JSON.stringify([
        "WorkflowDefinitionsLoadError",
        ["helpers/value.ts"],
        ["helpers/value.ts"],
        1,
      ]),
      stderr,
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("with no engine up, a change still keeps a version a waiting run needs", () =>
  Effect.gen(function* () {
    const changed = yield* Queue.unbounded<FileSystem.WatchEvent>();
    const { down, store } = storeDown(false);
    const { fileSystem, at, runtime } = yield* setup(
      (fileSystem) => ({ ...fileSystem, watch: () => Stream.fromQueue(changed) }),
      undefined,
      undefined,
      store,
    );
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const problem = (matches: (problem: string | null | undefined) => boolean) =>
        Workflows.wholeLists(workflows.watch).pipe(
          Stream.filter((snapshot) => matches(snapshot.definition?.problem)),
          Stream.runHead,
        );
      const held = yield* workflows.start("hold", {}, { idempotencyKey: "h" });
      yield* workflows.waitFor(held.runId, (run) => run.status === "waiting");
      // The change, the replacement and the restore all fail, so no engine is left to ask.
      down.now = true;
      yield* fileSystem.writeFileString(at("greet.ts"), greet("hello"));
      yield* Queue.offer(changed, { _tag: "Create", path: at("greet.ts") });
      yield* problem((text) => text?.includes("engine did not start") === true);
      yield* fileSystem.writeFileString(at("hold.ts"), greet("bye").replace('"greet"', '"bye"'));
      yield* Queue.offer(changed, { _tag: "Update", path: at("hold.ts") });
      down.now = false;
      yield* problem((text) => text?.includes("hold@1 is no longer defined") === true);
      yield* workflows.signal({ runId: held.runId, wait: "go" }, "go on", { id: "s1" });
      assert.equal(
        (yield* workflows.waitFor(held.runId, (run) => run.status === "completed")).result,
        "go on",
      );
    }).pipe(
      Effect.provide(runtime),
      Effect.scoped,
      Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect(
  "a reload does not wait for an agent that is still at work, and its step ends with the turn",
  () =>
    Effect.gen(function* () {
      const ended = yield* Deferred.make<AgentResult>();
      const started = yield* Deferred.make<void>();
      const { fileSystem, at, runtime } = yield* setup(undefined, undefined, {
        start: (input) =>
          Effect.as(Deferred.succeed(started, undefined), {
            threadId: "thread",
            turnId: input.key,
          }),
        uses: () => Effect.succeed({ used: [], unused: [] }),
        asked: () => Effect.succeed({ waitedMs: 0, waitingSince: null }),
        result: () => Deferred.await(ended),
        interrupt: () => Effect.succeed("stopped" as const),
      });
      yield* fileSystem.writeFileString(
        at("helper.ts"),
        `yunoo.workflow("helper", { version: 1, payload: Schema.Struct({}), returns: Schema.String }, () =>
  Effect.map(yunoo.agent("work", { brief: "Do it.", project: "p" }), (done) => done.value),
);
`,
      );
      const ticking = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.raceFirst(effect, Effect.forever(TestClock.adjust("1 second")));
      yield* Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
        const helped = yield* ticking(
          Effect.gen(function* () {
            const run = yield* workflows.start("helper", {}, { idempotencyKey: "a" });
            yield* Deferred.await(started);
            yield* workflows.waitFor(run.runId, (row) => row.status === "waiting");
            return run;
          }),
        );

        // The test clock stands still during the save, so an engine that waited for the agent's
        // step to finish would never stop: the step is not given up on, and the turn does not end.
        // The swap cannot be interrupted, so a stuck save is unblocked by ending the turn.
        const saving = yield* Effect.forkChild(definitions.save("greet.ts", greet("hello")));
        const saved = yield* Fiber.await(saving).pipe(
          Effect.timeoutOption("10 seconds"),
          TestClock.withLive,
        );
        if (Option.isNone(saved)) {
          yield* Deferred.succeed(ended, { ending: "completed", detail: "", reply: "late" });
          yield* ticking(Fiber.await(saving));
          assert.fail("The reload waited for the agent's turn to end.");
        }
        assert.isTrue(Exit.isSuccess(saved.value) && saved.value.value.changed);
        assert.equal((yield* workflows.get(helped.runId)).run.status, "waiting");

        // The turn ends after the reload, and the new engine carries its result into the run.
        yield* Deferred.succeed(ended, { ending: "completed", detail: "", reply: "all done" });
        const done = yield* ticking(
          workflows.waitFor(helped.runId, (run) => run.status === "completed"),
        );
        assert.equal(done.result, "all done");
      }).pipe(Effect.provide(runtime), Effect.scoped);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("cancellation stops linked launches and corrections acknowledged late", () =>
  Effect.gen(function* () {
    for (const late of ["work/0", "work/0/correct/0"]) {
      const started = yield* Deferred.make<void>();
      const reply = yield* Deferred.make<void>();
      const recorded = yield* Deferred.make<void>();
      const stops: Array<Parameters<WorkflowAgents["Service"]["interrupt"]>[0]> = [];
      const store = Layer.effect(
        WorkflowStore.WorkflowStore,
        Effect.map(WorkflowStore.make, (real) =>
          WorkflowStore.WorkflowStore.of({
            ...real,
            stepThread: (...args) =>
              real
                .stepThread(...args)
                .pipe(
                  Effect.tap(() =>
                    args[4]?.endsWith(`/${late}`)
                      ? Deferred.succeed(recorded, undefined)
                      : Effect.void,
                  ),
                ),
          }),
        ),
      );
      const { fileSystem, at, runtime } = yield* setup(
        undefined,
        undefined,
        {
          start: (input) =>
            (input.key.endsWith(`/${late}`)
              ? Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(reply)))
              : Effect.void
            ).pipe(Effect.as({ threadId: "thread", environment: "env-b", turnId: input.key })),
          uses: () => Effect.succeed({ used: [], unused: [] }),
          asked: () => Effect.succeed({ waitedMs: 0, waitingSince: null }),
          result: () => Effect.succeed({ ending: "completed", detail: "", reply: "" }),
          interrupt: (turn) =>
            Effect.sync(() => {
              if (!turn.turnId?.endsWith(`/${late}`)) return "ended" as const;
              stops.push(turn);
              return "stopped" as const;
            }),
        },
        store,
      );
      yield* fileSystem.writeFileString(
        at("helper.ts"),
        `yunoo.workflow("helper", { version: 1, payload: Schema.Struct({}) }, () =>
  Effect.asVoid(yunoo.agent("work", { brief: "Do it.", project: "p", environment: "env-b", returns: Schema.Struct({ head: Schema.String }) })),
);
`,
      );
      yield* Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const { runId } = yield* workflows.start("helper", {}, { idempotencyKey: late });
        yield* Deferred.await(started);
        yield* workflows.cancel(runId);
        yield* Deferred.succeed(reply, undefined);
        yield* Deferred.await(recorded);
        yield* workflows.sweep;
        assert.deepStrictEqual(stops, [
          { threadId: "thread", environment: "env-b", turnId: `${runId}/${late}` },
        ]);
      }).pipe(
        Effect.provide(runtime),
        Effect.scoped,
        Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))),
      );
    }
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect(
  "workflows are off until turned on, and a run left waiting when they are turned off goes on once they are on again",
  () =>
    Effect.gen(function* () {
      const { fileSystem, at, directory, made } = yield* setup();
      // Its top level counts the times it was loaded.
      yield* fileSystem.writeFileString(
        at("counted.ts"),
        "globalThis.yunooGatedLoads = (globalThis.yunooGatedLoads ?? 0) + 1;\nexport default [];\n",
      );
      const loads = () => (globalThis as { yunooGatedLoads?: number }).yunooGatedLoads ?? 0;
      yield* Effect.gen(function* () {
        const { turn, context } = yield* WorkflowRuntime.gate(made, directory);
        const workflows = Context.get(context, Workflows.Workflows);
        const definitions = Context.get(context, WorkflowRuntime.WorkflowDefinitions);
        const start = workflows.start("hold", {}, { idempotencyKey: "h" });

        assert.equal((yield* Effect.flip(start)).message, Workflows.OFF);
        assert.equal((yield* Effect.flip(workflows.list())).message, Workflows.OFF);
        assert.deepStrictEqual((yield* definitions.read).files, []);
        assert.equal(loads(), 0);

        yield* turn(true);
        assert.equal(loads(), 1);
        const held = yield* start;
        yield* workflows.waitFor(held.runId, (run) => run.status === "waiting");

        yield* turn(false);
        const signal = workflows.signal({ runId: held.runId, wait: "go" }, "go on", { id: "s1" });
        assert.equal((yield* Effect.flip(signal)).message, Workflows.OFF);

        yield* turn(true);
        yield* signal;
        const freed = yield* workflows.waitFor(held.runId, (run) => run.status === "completed");
        assert.equal(freed.result, "go on");
      }).pipe(Effect.scoped, Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))));
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a list sent while no engine runs is told from one that has the files", () =>
  Effect.gen(function* () {
    const { made, directory } = yield* setup();
    yield* Effect.gen(function* () {
      const { turn, context } = yield* WorkflowRuntime.gate(made, directory);
      const workflows = Context.get(context, Workflows.Workflows);
      const lists = yield* Queue.unbounded<string>();
      yield* workflows.watch.pipe(
        Stream.filter((update) => !("_tag" in update)),
        Stream.runForEach((list) =>
          Queue.offer(lists, "definition" in list && list.definition ? "files" : "none"),
        ),
        Effect.forkScoped,
      );
      // Turned off and on again, as when automations are turned on or off beside allowed files.
      assert.equal(yield* Queue.take(lists), "none");
      yield* turn(true);
      assert.equal(yield* Queue.take(lists), "files");
      yield* turn(false);
      assert.equal(yield* Queue.take(lists), "none");
      yield* turn(true);
      assert.equal(yield* Queue.take(lists), "files");
    }).pipe(Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

/** `definition`, made so that no engine can take it. */
const breaking = (definition: WorkflowDefinition): WorkflowDefinition =>
  Object.defineProperty({ ...definition }, "payload", {
    enumerable: true,
    get: () => {
      throw new Error("This version is broken.");
    },
  });

const health = Effect.flatMap(
  WorkflowRuntime.WorkflowDefinitions,
  (definitions) => definitions.health,
);

/** The store, down for as long as `now` is true: no engine starts then. `builds` counts tries. */
const storeDown = (now: boolean) => {
  const down = { now, builds: 0 };
  const store = Layer.effect(
    WorkflowStore.WorkflowStore,
    Effect.suspend(() => {
      down.builds += 1;
      const away = Effect.suspend(() =>
        down.now ? Effect.die(new Error("The database is away.")) : Effect.void,
      );
      return Effect.andThen(
        away,
        Effect.map(WorkflowStore.make, (store) => ({
          ...store,
          triggerIds: Effect.andThen(away, store.triggerIds),
        })),
      );
    }),
  );
  return { down, store };
};
/** A store where the next change made to the engine that runs fails once `next` is set. */
const changeFails = (error: () => Error) => {
  const fails = { next: false };
  const store = Layer.effect(
    WorkflowStore.WorkflowStore,
    Effect.map(WorkflowStore.make, (store) => ({
      ...store,
      triggersKeep: (...input: Parameters<typeof store.triggersKeep>) =>
        Effect.suspend(() => {
          if (!fails.next) return store.triggersKeep(...input);
          fails.next = false;
          return Effect.die(error());
        }),
    })),
  );
  return { fails, store };
};

it.effect.each(["breaks", "was never made"] as const)(
  "sets aside a version that %s, without a restart, and its run ends on it once it is sound",
  (how) =>
    Effect.gen(function* () {
      let broken = false;
      let written = 0;
      const made = (version: number) => {
        if (broken && version === 1 && how === "was never made") {
          return { name: "beside", version, problem: "It does not read.", unreadable: true };
        }
        const definition = workflow(
          "beside",
          { version, payload: Schema.Struct({}), returns: Schema.String },
          () =>
            Effect.gen(function* () {
              yield* step(
                "write",
                { returns: Schema.Number },
                Effect.sync(() => ++written),
              );
              yield* wait("go", { returns: Schema.String });
              return `done by ${version}`;
            }),
        );
        return broken && version === 1 ? breaking(definition) : definition;
      };
      const { down, store } = storeDown(false);
      const { publish, runtime } = yield* published({ made, store });
      const begun = yield* Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const { runId } = yield* workflows.start("beside", {}, { idempotencyKey: "a", version: 1 });
        yield* workflows.waitFor(runId, (run) => run.status === "waiting");
        return runId;
      }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
      // The server starts again on a new version, with no other copy of the broken one.
      broken = true;
      yield* publish(2);
      yield* Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        assert.isTrue(yield* starts("beside", 2), "the sound version does not run");
        assert.deepStrictEqual(yield* health, {
          stopped: false,
          unread: false,
          aside: new Map<string, "broken" | "unreadable">([
            ["beside@1", how === "breaks" ? "broken" : "unreadable"],
          ]),
        });
        yield* Effect.sleep("1 minute");
        const before = down.builds;
        yield* Effect.sleep("10 minutes");
        assert.strictEqual(down.builds, before);
        assert.isNull((yield* workflows.get(begun)).run.endedAt);
        const start = workflows.start("beside", {}, { idempotencyKey: "b", version: 1 });
        assert.strictEqual((yield* Effect.flip(start))._tag, "WorkflowNotRegisteredError");
        // What comes for the run meanwhile is kept for it.
        yield* workflows.signal({ runId: begun, wait: "go" }, "go on", { id: "s" });
        yield* Effect.sleep("10 minutes");
        assert.isNull((yield* workflows.get(begun)).run.endedAt);
        broken = false;
        const done = yield* workflows
          .waitFor(begun, (run) => run.endedAt !== null)
          .pipe(Effect.timeout("5 minutes"));
        assert.strictEqual(done.result, "done by 1");
        assert.strictEqual((yield* health).aside.size, 0);
        assert.strictEqual(written, 2, "a step that had written was done again");
        yield* start;
      }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("goes on with a version that ran when it breaks, and takes in the others", () =>
  Effect.gen(function* () {
    let broken = false;
    const { publish, runtime } = yield* published({
      made: (version) =>
        broken && version === 1 ? breaking(waitsForWord(version)) : waitsForWord(version),
    });
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      yield* workflows.start("beside", {}, { idempotencyKey: "kept", version: 1 });
      broken = true;
      yield* publish(2);
      assert.isTrue(yield* starts("beside", 2), "the version published since does not run");
      yield* Effect.forEach(yield* workflows.list(), ({ runId }) =>
        workflows
          .signal({ runId, wait: "go" }, "go on", { id: runId })
          .pipe(
            Effect.andThen(workflows.waitFor(runId, (run) => run.status === "completed")),
            Effect.timeout("5 minutes"),
          ),
      );
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each([
  { why: "the database is away", errcode: 5 },
  { why: "it cannot be made", errcode: undefined },
])("a change that fails as $why leaves what ran, then goes in by itself", ({ errcode }) =>
  Effect.gen(function* () {
    const { fails, store } = changeFails(() =>
      Object.assign(new Error("It did not go in."), errcode === undefined ? {} : { errcode }),
    );
    const logged: Array<string> = [];
    const logs = Logger.layer([
      Logger.make(({ message }) => void logged.push([message].flat().map(String).join(" "))),
    ]);
    const { publish, runtime } = yield* published({ store });
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const { runId } = yield* workflows.start("beside", {}, { idempotencyKey: "a", version: 1 });
      yield* workflows.waitFor(runId, (run) => run.status === "waiting");
      const problems = yield* Queue.unbounded<string | null>();
      yield* Workflows.wholeLists(workflows.watch).pipe(
        Stream.runForEach((at) => Queue.offer(problems, at.definition?.problem ?? null)),
        Effect.forkScoped,
      );
      assert.isNull(yield* Queue.take(problems));
      fails.next = true;
      yield* publish(2);
      const said = yield* Queue.take(problems);
      if (errcode === undefined) {
        // Another engine starts with it, as nothing says that trying again would do.
        assert.isNull(said);
        assert.isTrue(
          logged.some((line) => line.startsWith("The workflow engine starts again, as it could")),
        );
      } else {
        assert.include(said ?? "", "The change does not run yet, and what ran before still does.");
        yield* workflows.start("beside", {}, { idempotencyKey: "b", version: 1 });
        yield* Queue.take(problems).pipe(Effect.repeat({ until: (problem) => problem === null }));
        assert.isFalse(logged.some((line) => line.startsWith("The workflow engine starts again")));
      }
      assert.isTrue(yield* starts("beside", 2));
      yield* workflows.signal({ runId, wait: "go" }, "go on", { id: "s" });
      const done = yield* workflows.waitFor(runId, (run) => run.endedAt !== null);
      assert.deepStrictEqual([done.version, done.result], [1, "go on"]);
    }).pipe(Effect.provide(Layer.provideMerge(runtime, logs)), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("starts again by itself after no engine could, and its waiting run goes on", () =>
  Effect.gen(function* () {
    const { down, store } = storeDown(false);
    const { publish, runtime } = yield* published({ store });
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const { runId } = yield* workflows.start("beside", {}, { idempotencyKey: "a", version: 1 });
      yield* workflows.waitFor(runId, (run) => run.status === "waiting");
      down.now = true;
      yield* publish(2);
      yield* Effect.sleep("1 minute");
      const start = workflows.start("beside", {}, { idempotencyKey: "b", version: 2 });
      assert.strictEqual((yield* Effect.flip(start))._tag, "WorkflowNotRegisteredError");
      assert.include((yield* Effect.flip(workflows.get(runId))).message, "stopped for now");
      // Tried again and again, it never says it runs in between.
      const said = new Set<boolean>();
      for (let minute = 0; minute < 120; minute++) {
        said.add((yield* health).stopped);
        yield* Effect.sleep("1 minute");
      }
      assert.deepStrictEqual([...said], [true]);
      // Every five minutes at most, and it never gives up.
      const before = down.builds;
      yield* Effect.sleep("1 hour");
      assert.isAtLeast(down.builds - before, 20);
      assert.isAtMost(down.builds - before, 26);
      down.now = false;
      yield* Effect.sleep("6 minutes");
      yield* start;
      assert.isFalse((yield* health).stopped);
      yield* workflows.signal({ runId, wait: "go" }, "go on", { id: "s" });
      const done = yield* workflows.waitFor(runId, (run) => run.endedAt !== null);
      assert.deepStrictEqual([done.version, done.result], [1, "go on"]);
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("starts by itself when no engine could as the server started", () =>
  Effect.gen(function* () {
    const { down, store } = storeDown(true);
    const { runtime } = yield* published({ store });
    yield* Effect.gen(function* () {
      yield* Workflows.Workflows;
      yield* Effect.sleep("1 minute");
      down.now = false;
      yield* Effect.sleep("3 minutes");
      assert.isTrue(yield* starts("beside", 1));
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each(["as the server starts", "while it runs"] as const)(
  "tries for as long as it takes when nothing runs, %s",
  (when) =>
    Effect.gen(function* () {
      const seen = { down: when === "as the server starts", builds: 0 };
      const { publish, runtime } = yield* published({
        engine: (definitions) =>
          Layer.effect(
            Workflows.Workflows,
            Effect.suspend(() => {
              if (definitions.length === 0) return Effect.succeed(Workflows.disabled);
              seen.builds += 1;
              return seen.down
                ? Effect.die(new Error("No engine starts for now."))
                : Effect.succeed(
                    Workflows.Workflows.of({
                      ...Workflows.disabled,
                      start: () => Effect.succeed({ runId: "started" }),
                    }),
                  );
            }),
          ),
      });
      yield* Effect.gen(function* () {
        yield* Workflows.Workflows;
        seen.down = true;
        yield* publish(2);
        yield* Effect.sleep("2 hours");
        const before = seen.builds;
        yield* Effect.sleep("1 hour");
        assert.isAtLeast(seen.builds - before, 10);
        seen.down = false;
        yield* Effect.sleep("6 minutes");
        assert.isTrue(yield* starts("beside", 2));
      }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("counts its tries though another version stays aside", () =>
  Effect.gen(function* () {
    const seen = { broken: [1, 5], refused: 0 };
    const changes = yield* Queue.unbounded<void>();
    const { runtime } = yield* setup(
      undefined,
      (definitions) =>
        Layer.effect(
          Workflows.Workflows,
          Effect.suspend(() => {
            if (
              seen.broken.length === 2 ||
              definitions.some((each) => each.version === 1 && each.parked)
            ) {
              return Effect.succeed(Workflows.disabled);
            }
            seen.refused += 1;
            return Effect.die(new Error("No engine starts with version 1."));
          }),
        ),
      undefined,
      undefined,
      {
        files: false,
        definitions: () =>
          Effect.sync(() =>
            [1, 5, 9].map((version) =>
              seen.broken.includes(version)
                ? breaking(waitsForWord(version))
                : waitsForWord(version),
            ),
          ),
        owns: (name) => name === "beside",
        changes: Stream.fromQueue(changes),
      },
      true,
    );
    yield* Effect.gen(function* () {
      yield* Workflows.Workflows;
      yield* Effect.sleep("1 minute");
      seen.broken = [5];
      yield* Effect.sleep("2 hours");
      assert.strictEqual(seen.refused, 6);
      yield* Queue.offer(changes, undefined);
      yield* Effect.sleep("1 minute");
      assert.isAbove(seen.refused, 6);
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each(["an answer", "its deadline"] as const)(
  "starts the next engine at once after %s came for a run whose version is set aside",
  (what) =>
    Effect.gen(function* () {
      let broken = false;
      const { publish, runtime } = yield* published({
        made: (version) => {
          const definition = workflow(
            "beside",
            { version, payload: Schema.Struct({}), returns: Schema.String },
            () =>
              wait("go", {
                returns: Schema.String,
                ...(what === "an answer" ? {} : { timeout: "2 minutes" }),
              }).pipe(Effect.map(Option.getOrElse(() => "over time"))),
          );
          return broken && version === 1 ? breaking(definition) : definition;
        },
      });
      const runId = yield* Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const run = yield* workflows.start("beside", {}, { idempotencyKey: "a", version: 1 });
        yield* workflows.waitFor(run.runId, (at) => at.status === "waiting");
        return run.runId;
      }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
      broken = true;
      yield* publish(2);
      yield* Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        assert.isTrue(yield* starts("beside", 2));
        if (what === "an answer") {
          yield* workflows.signal({ runId, wait: "go" }, "go on", { id: "s" });
        }
        yield* Effect.sleep("5 minutes");
        // Twelve seconds, each given time to be used: a slow machine does not count as a wait.
        yield* clockRuns.close;
        yield* publish(3);
        const second = TestClock.withLive(Effect.sleep("300 millis")).pipe(
          Effect.andThen(TestClock.adjust("1 second")),
        );
        const next = yield* starts("beside", 3).pipe(
          Effect.raceFirst(Effect.as(Effect.repeat(second, { times: 11 }), false)),
        );
        yield* clockRuns.open;
        assert.isTrue(next, "the next engine waited for the one before");
        broken = false;
        const done = yield* workflows
          .waitFor(runId, (run) => run.endedAt !== null)
          .pipe(Effect.timeout("5 minutes"));
        assert.strictEqual(done.result, what === "an answer" ? "go on" : "over time");
      }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each(["breaks", "was never made"] as const)(
  "stops the runs of a version that %s, which start nothing once it is back",
  (how) =>
    Effect.gen(function* () {
      const seen = { broken: false, ended: [] as Array<string>, ran: [] as Array<string> };
      type OnEnd = NonNullable<WorkflowRuntime.UnsoundDefinition["onEnd"]>;
      const onEnd = (_payload: object, end: Parameters<OnEnd>[1]) =>
        Effect.sync(() => void seen.ended.push(`${end.id} ${end.outcome}`));
      const { publish, runtime } = yield* published({
        made: (version) => {
          if (seen.broken && version === 1 && how === "was never made") {
            return { name: "beside", version, problem: "It does not read.", onEnd };
          }
          const definition = workflow(
            "beside",
            {
              version,
              payload: Schema.Struct({}),
              returns: Schema.String,
              concurrency: 1,
              onEnd,
            },
            (_input, run) =>
              Effect.gen(function* () {
                yield* step(
                  "write",
                  { returns: Schema.Number },
                  Effect.sync(() => seen.ran.push(run.id)),
                );
                yield* wait("go", { returns: Schema.String });
                return "done";
              }),
          );
          return seen.broken && version === 1 ? breaking(definition) : definition;
        },
      });
      const [first, second, third] = yield* Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const started = yield* Effect.forEach(["a", "b", "c"], (key) =>
          workflows
            .start("beside", {}, { idempotencyKey: key, version: 1 })
            .pipe(Effect.tap(() => Effect.sleep("3 seconds"))),
        );
        yield* workflows.waitFor(started[0]!.runId, (run) => run.status === "waiting");
        return started.map((run) => run.runId) as [string, string, string];
      }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
      assert.deepStrictEqual(seen.ran, [first]);
      seen.broken = true;
      yield* publish(2);
      yield* Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        yield* Effect.sleep("1 minute");
        const paused = "The automation was paused before this run started.";
        assert.isFalse(yield* workflows.cancelQueued(first, paused), "it had begun");
        assert.isTrue(yield* workflows.cancelQueued(second, paused));
        assert.isTrue(yield* workflows.cancel(first));
        const told = seen.ended.filter((each) => each === `${first} cancelled`);
        // A cleanup is given its payload: one that cannot be read is for the version to read.
        assert.lengthOf(told, how === "breaks" ? 0 : 1);
        // The third has its place now, and still did nothing.
        yield* Effect.sleep("1 minute");
        assert.isTrue(yield* workflows.cancelQueued(third, paused));
        seen.broken = false;
        yield* publish(1);
        yield* Effect.sleep("5 minutes");
        assert.deepStrictEqual(seen.ran, [first], "a run began after it was stopped");
        assert.sameMembers(
          seen.ended,
          [first, second, third].map((runId) => `${runId} cancelled`),
        );
      }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a run that waits still does once refused a stop while its version was set aside", () =>
  Effect.gen(function* () {
    let broken = false;
    const { publish, runtime } = yield* published({
      made: (version) =>
        broken && version === 1 ? breaking(waitsForWord(version)) : waitsForWord(version),
    });
    const runId = yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const run = yield* workflows.start("beside", {}, { idempotencyKey: "a", version: 1 });
      yield* workflows.waitFor(run.runId, (row) => row.status === "waiting");
      return run.runId;
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
    broken = true;
    yield* publish(2);
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      yield* Effect.sleep("1 minute");
      assert.isFalse(yield* workflows.cancelQueued(runId, "paused"));
      broken = false;
      yield* publish(1);
      yield* Effect.sleep("5 minutes");
      assert.strictEqual(yield* seeThrough("go"), "completed");
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("starts what came due while its version was set aside, once it is back", () =>
  Effect.gen(function* () {
    let broken = false;
    const { runtime } = yield* published({
      made: (version) => {
        const definition = workflow(
          "beside",
          { version, payload: Tick, returns: Schema.String, triggers: [every("1 hour")] },
          () => Effect.succeed("done"),
        );
        return broken ? breaking(definition) : definition;
      },
    });
    const runs = Effect.flatMap(Workflows.Workflows, (workflows) =>
      Effect.map(workflows.list(), (all) => all.length),
    );
    yield* Effect.gen(function* () {
      yield* Effect.sleep("30 minutes");
      assert.strictEqual(yield* runs, 0);
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
    broken = true;
    yield* Effect.gen(function* () {
      yield* Effect.sleep("1 hour");
      assert.strictEqual(yield* runs, 0);
      broken = false;
      yield* Effect.sleep("2 minutes");
      assert.strictEqual(yield* runs, 1);
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("sets aside only what the engine cannot run of a file, and says why", () =>
  Effect.gen(function* () {
    const { fileSystem, at, runtime } = yield* setup(
      undefined,
      undefined,
      undefined,
      undefined,
      {
        files: true,
        definitions: () => Effect.succeed([waitsForWord(1)]),
        owns: (name) => name === "beside",
        changes: Stream.empty,
      },
      true,
    );
    const file = (triggers: string) =>
      ["fine", "oops"]
        .map(
          (name) =>
            `yunoo.workflow("${name}", { version: 1, payload: Schema.Struct({}), returns: Schema.String, triggers: [${name === "oops" ? triggers : ""}] }, () => yunoo.wait("go", { returns: Schema.String }).pipe(Effect.map(Option.getOrElse(() => "nobody"))));\n`,
        )
        .join("");
    const wrong = file('{ kind: "schedule", id: "a" }');
    const runId = yield* Effect.gen(function* () {
      const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
      const refused = yield* definitions.save("mixed.ts", wrong);
      assert.isFalse(refused.changed);
      assert.include(refused.problems[0]?.message, "yunoo.every");
      assert.deepStrictEqual((yield* definitions.save("mixed.ts", file(""))).problems, []);
      const workflows = yield* Workflows.Workflows;
      const run = yield* workflows.start("oops", {}, { idempotencyKey: "a" });
      yield* workflows.waitFor(run.runId, (row) => row.status === "waiting");
      return run.runId;
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
    yield* fileSystem.writeFileString(at("mixed.ts"), wrong);
    yield* Effect.gen(function* () {
      const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
      const workflows = yield* Workflows.Workflows;
      assert.isTrue(yield* starts("beside", 1), "the automations do not run");
      assert.isTrue(yield* starts("fine", 1), "the other workflow of the file does not run");
      const start = workflows.start("oops", {}, { idempotencyKey: "b" });
      assert.strictEqual((yield* Effect.flip(start))._tag, "WorkflowNotRegisteredError");
      assert.include(
        (yield* definitions.read).files.find((file) => file.name === "mixed.ts")?.problems[0]
          ?.message,
        "yunoo.every",
      );
      yield* Effect.sleep("10 minutes");
      assert.isNull((yield* workflows.get(runId)).run.endedAt);
      yield* definitions.save("mixed.ts", file(""));
      yield* workflows.signal({ runId, wait: "go" }, "go on", { id: "s" });
      const done = yield* workflows
        .waitFor(runId, (run) => run.endedAt !== null)
        .pipe(Effect.timeout("5 minutes"));
      assert.strictEqual(done.result, "go on");
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("stops trying a version no engine starts with, until something changes", () =>
  Effect.gen(function* () {
    let builds = 0;
    const { publish, runtime } = yield* published({
      made: (version) => waitsForWord(version),
      engine: (definitions) =>
        Layer.effect(
          Workflows.Workflows,
          Effect.suspend(() => {
            builds += 1;
            return definitions.some(({ version }) => version === 3)
              ? Effect.die(new Error("No engine starts with it."))
              : Effect.succeed(
                  Workflows.Workflows.of({
                    ...Workflows.disabled,
                    start: () => Effect.succeed({ runId: "started" }),
                  }),
                );
          }),
        ),
    });
    yield* Effect.gen(function* () {
      yield* Workflows.Workflows;
      yield* publish(3);
      yield* Effect.sleep("1 hour");
      // Each try is an engine that fails, then the one before again.
      assert.strictEqual(builds, 1 + 6 * 2);
      assert.isTrue(yield* starts("beside", 1), "what ran before does not run");
      yield* Effect.sleep("1 hour");
      assert.strictEqual(builds, 1 + 6 * 2);
      yield* publish(3);
      yield* Effect.sleep("1 minute");
      assert.isAbove(builds, 1 + 6 * 2);
      yield* publish(4);
      yield* Effect.sleep("1 minute");
      const after = builds;
      yield* Effect.sleep("1 hour");
      assert.strictEqual(builds, after);
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("stops at once while it waits to start an engine again, and says nothing of it", () =>
  Effect.gen(function* () {
    const said: Array<string> = [];
    const logger = Logger.make(({ message }) => {
      said.push(String(message));
    });
    const building = yield* Deferred.make<void>();
    let builds = 0;
    const { publish, runtime } = yield* published({
      engine: () =>
        Layer.effect(
          Workflows.Workflows,
          Effect.gen(function* () {
            builds += 1;
            if (builds > 1) {
              yield* Deferred.succeed(building, undefined);
              return yield* Effect.never;
            }
            return Workflows.disabled;
          }),
        ),
    });
    const server = yield* Scope.make();
    yield* Effect.gen(function* () {
      yield* Layer.buildWithScope(runtime, server);
      yield* publish(2);
      yield* Deferred.await(building);
    }).pipe(Effect.provide(Logger.layer([logger])), ticking);
    const stopped = yield* Scope.close(server, Exit.void).pipe(
      Effect.timeoutOption("10 seconds"),
      TestClock.withLive,
    );
    assert.isTrue(Option.isSome(stopped), "it did not stop");
    assert.strictEqual(builds, 2);
    assert.deepStrictEqual(
      said.filter((line) => line.includes("did not start")),
      [],
    );

    const { store } = storeDown(true);
    const waiting = yield* published({ store });
    const other = yield* Scope.make();
    yield* Layer.buildWithScope(waiting.runtime, other).pipe(
      Effect.andThen(Effect.sleep("20 minutes")),
      ticking,
    );
    const closed = yield* Scope.close(other, Exit.void).pipe(
      Effect.timeoutOption("10 seconds"),
      TestClock.withLive,
    );
    assert.isTrue(Option.isSome(closed), "it did not stop while it waited");
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each([
  { by: "in the app", checks: 2 },
  { by: "by hand", checks: 1 },
])("keeps what a run starts on as its file is taken away $by, and says why", ({ by, checks }) =>
  Effect.gen(function* () {
    const changed = yield* Queue.unbounded<FileSystem.WatchEvent>();
    const starting = yield* Deferred.make<void>();
    const checked = yield* Deferred.make<void>();
    let looks = -1;
    // The run is stored after the checks for runs, and before its engine goes.
    const store = Layer.effect(
      WorkflowStore.WorkflowStore,
      Effect.map(WorkflowStore.WorkflowStore, (real) => ({
        ...real,
        unfinished: Effect.suspend(() => {
          if (looks >= 0) looks += 1;
          return Effect.tap(real.unfinished, () =>
            looks === checks ? Deferred.succeed(checked, undefined) : Effect.void,
          );
        }),
        runStarted: (...input: Parameters<typeof real.runStarted>) =>
          Deferred.succeed(starting, undefined).pipe(
            Effect.andThen(Deferred.await(checked)),
            Effect.andThen(real.runStarted(...input)),
          ),
      })),
    ).pipe(Layer.provide(WorkflowStore.layer));
    const { at, fileSystem, runtime } = yield* setup(
      (real) => ({ ...real, watch: () => Stream.fromQueue(changed) }),
      undefined,
      undefined,
      store,
    );
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
      const start = yield* workflows
        .start("hold", {}, { idempotencyKey: "h" })
        .pipe(Effect.forkScoped);
      yield* Deferred.await(starting);
      looks = 0;
      const why = "hold@1 is no longer defined, and 1 of";
      if (by === "in the app") {
        const removed = yield* definitions.remove("hold.ts");
        assert.isFalse(removed.changed);
        assert.include(removed.problems[0]?.message ?? "", why);
        assert.strictEqual(yield* fileSystem.readFileString(at("hold.ts")), hold);
      } else {
        yield* fileSystem.remove(at("hold.ts"));
        yield* Queue.offer(changed, { _tag: "Remove", path: at("hold.ts") });
        const { problems } = yield* definitions.read.pipe(
          Effect.repeat({
            until: (read) => read.problems.length > 0,
            schedule: Schedule.spaced("1 second"),
          }),
          Effect.timeout("5 minutes"),
        );
        assert.include(problems[0]?.message ?? "", why);
      }
      const { runId } = yield* Fiber.join(start);
      yield* workflows.signal({ runId, wait: "go" }, "go on", { id: "s" });
      const done = yield* workflows
        .waitFor(runId, (run) => run.endedAt !== null)
        .pipe(Effect.timeout("5 minutes"));
      assert.strictEqual(done.result, "go on");
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect(
  "ends the waits of the other runs while one whose version is set aside is over time",
  () =>
    Effect.gen(function* () {
      let broken = false;
      const { publish, runtime } = yield* published({
        made: (version) => {
          const definition = workflow(
            "beside",
            { version, payload: Schema.Struct({}), returns: Schema.String },
            () =>
              wait("go", { returns: Schema.String, timeout: "3 minutes" }).pipe(
                Effect.map(Option.getOrElse(() => `over time on ${version}`)),
              ),
          );
          return broken && version === 1 ? breaking(definition) : definition;
        },
      });
      const start = (version: number) =>
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          const { runId } = yield* workflows.start(
            "beside",
            {},
            { idempotencyKey: `run-${version}`, version },
          );
          yield* workflows.waitFor(runId, (run) => run.status === "waiting");
          return runId;
        });
      const first = yield* start(1).pipe(Effect.provide(runtime), Effect.scoped, ticking);
      broken = true;
      yield* publish(2);
      yield* Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        assert.isTrue(yield* starts("beside", 2), "the sound version does not run");
        yield* Effect.sleep("5 minutes");
        const second = yield* start(2);
        const resultOf = (runId: string) =>
          workflows
            .waitFor(runId, (run) => run.endedAt !== null)
            .pipe(
              Effect.map((run) => run.result),
              Effect.timeoutOrElse({
                duration: "10 minutes",
                orElse: () => Effect.succeed("stuck"),
              }),
            );
        assert.strictEqual(yield* resultOf(second), "over time on 2");
        assert.isNull((yield* workflows.get(first)).run.endedAt);
        broken = false;
        assert.strictEqual(yield* resultOf(first), "over time on 1");
      }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

/** A run paused at a step only a person can have tried again, with what the step did so far. */
const pausedAtStep = Effect.fn("pausedAtStep")(function* (store?: typeof WorkflowStore.layer) {
  const seen = { tries: 0, writes: 0, fixed: false, broken: false };
  const gate: { entered?: Deferred.Deferred<void> } = {};
  const { publish, runtime } = yield* published({
    ...(store === undefined ? {} : { store }),
    made: (version) => {
      const definition = workflow(
        "beside",
        { version, payload: Schema.Struct({}), returns: Schema.String, resumeAfter: [] },
        () =>
          step(
            "write",
            { returns: Schema.Number },
            Effect.gen(function* () {
              seen.tries += 1;
              if (!seen.fixed) return yield* Effect.fail("It is not connected.");
              const { entered } = gate;
              delete gate.entered;
              if (entered !== undefined) {
                yield* Deferred.succeed(entered, undefined);
                return yield* Effect.never;
              }
              return ++seen.writes;
            }),
          ).pipe(Effect.as(`done by ${version}`)),
      );
      return seen.broken && version === 1 ? breaking(definition) : definition;
    },
  });
  const pause = Effect.gen(function* () {
    const workflows = yield* Workflows.Workflows;
    const { runId } = yield* workflows.start("beside", {}, { idempotencyKey: "a", version: 1 });
    const { updatedAt } = yield* workflows.waitFor(runId, (run) => run.status === "paused");
    seen.fixed = true;
    return { runId, pausedAt: updatedAt };
  });
  const untouched = Effect.fn("untouched")(function* (runId: string) {
    const workflows = yield* Workflows.Workflows;
    yield* Effect.sleep("10 minutes");
    assert.strictEqual((yield* workflows.get(runId)).run.status, "paused");
    assert.deepStrictEqual([seen.tries, seen.writes], [1, 0], "a step ran without being asked");
  });
  const ends = Effect.fn("ends")(function* (runId: string) {
    const workflows = yield* Workflows.Workflows;
    const done = yield* workflows
      .waitFor(runId, (run) => run.endedAt !== null)
      .pipe(Effect.timeout("5 minutes"));
    assert.strictEqual(done.result, "done by 1");
    yield* Effect.sleep("5 minutes");
    assert.strictEqual(seen.writes, 1);
  });
  return { ends, gate, pause, publish, runtime, seen, untouched };
});

it.effect("keeps a run paused as engines and the server start again, until it is resumed", () =>
  Effect.gen(function* () {
    const { ends, pause, publish, runtime, untouched } = yield* pausedAtStep();
    const { runId, pausedAt } = yield* Effect.gen(function* () {
      const paused = yield* pause;
      yield* publish(2);
      yield* untouched(paused.runId);
      return paused;
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      yield* untouched(runId);
      assert.isTrue(yield* workflows.resume(runId, { pausedAt }));
      yield* ends(runId);
      assert.isFalse(yield* workflows.resume(runId, { pausedAt }));
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each(["an engine", "the server"] as const)(
  "goes on with a run resumed just before %s starts again, and writes once",
  (what) =>
    Effect.gen(function* () {
      const { fails, store } = changeFails(() => new Error("It cannot change."));
      const { ends, gate, pause, publish, runtime } = yield* pausedAtStep(store);
      const resumed = yield* Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const { runId, pausedAt } = yield* pause;
        const entered = yield* Deferred.make<void>();
        gate.entered = entered;
        assert.isTrue(yield* workflows.resume(runId, { pausedAt }));
        yield* Deferred.await(entered);
        if (what === "an engine") {
          // As a change it cannot take has another engine start.
          fails.next = true;
          yield* publish(2);
          yield* ends(runId);
        }
        return runId;
      }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
      if (what === "the server") {
        yield* ends(resumed).pipe(Effect.provide(runtime), Effect.scoped, ticking);
      }
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("takes no resume of a run whose version is set aside, and one once it is back", () =>
  Effect.gen(function* () {
    const { ends, pause, publish, runtime, seen, untouched } = yield* pausedAtStep();
    const { runId, pausedAt } = yield* pause.pipe(Effect.provide(runtime), Effect.scoped, ticking);
    seen.broken = true;
    yield* publish(2);
    yield* Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      yield* untouched(runId);
      const refused = yield* Effect.flip(workflows.resume(runId, { pausedAt }));
      assert.strictEqual(refused._tag, "WorkflowNotRegisteredError");
      assert.strictEqual(
        refused.message,
        "This run cannot go on for now: its version cannot run. It stays paused.",
      );
      yield* untouched(runId);
      seen.broken = false;
      yield* untouched(runId);
      assert.isTrue(yield* workflows.resume(runId, { pausedAt }));
      yield* ends(runId);
    }).pipe(Effect.provide(runtime), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);
