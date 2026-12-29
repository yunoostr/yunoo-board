#!/usr/bin/env node
// Run by .github/workflows/release-mobile.yml, once per platform and without any Expo key:
//   plan    chooses between a build, an update and nothing, and writes the plan
//   record  writes the marker the next release reads, once the plan succeeded
// See docs/operations/03_release.md#build-update-or-nothing.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";

import { commandOutput } from "./lib/command-output.ts";
import {
  type LastSent,
  MobileReleasePlan,
  MobileReleaseRequest,
  MobileSent,
  phoneChanges,
  phoneSources,
  planMobileRelease,
  type PlanInput,
} from "./lib/mobile-release-plan.ts";
import { MobilePlatform, mobileRuntimeVersion } from "./mobile-runtime-version.ts";

const WORKFLOW = ".github/workflows/release-mobile.yml";

export class MobileReleaseStopped extends Schema.TaggedError<MobileReleaseStopped>()(
  "MobileReleaseStopped",
  { message: Schema.String },
) {}

const Artifacts = Schema.Struct({
  total_count: Schema.Number,
  artifacts: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      expired: Schema.Boolean,
      created_at: Schema.String,
      workflow_run: Schema.NullOr(Schema.Struct({ id: Schema.Number })),
    }),
  ),
});
const Run = Schema.Struct({
  id: Schema.Number,
  path: Schema.String,
  event: Schema.String,
  head_sha: Schema.String,
  head_branch: Schema.NullOr(Schema.String),
});
type Run = typeof Run.Type;
const Runs = Schema.Struct({ workflow_runs: Schema.Array(Run) });
const decodeSent = Schema.decodeEffect(Schema.fromJsonString(MobileSent));
const Comparison = Schema.Struct({ status: Schema.String });

const decodeAnswer = <A, I>(schema: Schema.Codec<A, I>) =>
  Schema.decodeEffect(Schema.fromJsonString(schema));

const github = Effect.fn("releaseMobile.github")(function* <A, I>(
  schema: Schema.Codec<A, I>,
  path: string,
) {
  const repository = yield* Config.NonEmptyString("GITHUB_REPOSITORY");
  const text = yield* commandOutput("gh", ["api", `repos/${repository}/${path}`]);
  return yield* decodeAnswer(schema)(text);
});

/** Whether `commit` holds `ancestor`, or is it. */
const order = Effect.fn("releaseMobile.order")(function* (ancestor: string, commit: string) {
  const { status } = yield* github(Comparison, `compare/${ancestor}...${commit}`);
  return status === "identical" ? "same" : status === "ahead" ? "newer" : "other";
});

/** Any workflow can upload an artifact under any name, a pull request's too. */
const isRelease = Effect.fn("releaseMobile.isRelease")(function* (run: Run) {
  if (run.path !== WORKFLOW || !["release", "workflow_dispatch"].includes(run.event)) return false;
  return (yield* order(run.head_sha, "main")) !== "other";
});

const newestFirst = <A extends { readonly created_at: string }>(artifacts: ReadonlyArray<A>) =>
  artifacts.toSorted((a, b) => b.created_at.localeCompare(a.created_at));

const readMarker = Effect.fn("releaseMobile.readMarker")(function* (name: string, runId: number) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repository = yield* Config.NonEmptyString("GITHUB_REPOSITORY");
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-mobile-sent-" });
  const target = ["--name", name, "--dir", directory];
  yield* commandOutput("gh", ["run", "download", String(runId), "--repo", repository, ...target]);
  const text = yield* fs.readFileString(path.join(directory, "sent.json"));
  return yield* decodeSent(text);
}, Effect.scoped);

/**
 * Releases up to 0.8.0 left another marker and could not receive updates. One still there means no
 * newer marker ever existed: it would have expired later.
 */
const lastBuildWithoutUpdates = Effect.fn("releaseMobile.lastBuildWithoutUpdates")(function* (
  platform: MobilePlatform,
) {
  const { workflow_runs } = yield* github(
    Runs,
    "actions/workflows/release-mobile.yml/runs?per_page=30",
  );
  const marker = new RegExp(`^build-mobile-${platform}-[0-9a-f]{64}$`);
  const found = yield* Effect.forEach(
    workflow_runs,
    (run) =>
      github(Artifacts, `actions/runs/${run.id}/artifacts?per_page=100`).pipe(
        Effect.map(({ artifacts }) =>
          artifacts
            .filter(({ expired, name }) => !expired && marker.test(name))
            .map(({ created_at }) => ({ created_at, run })),
        ),
      ),
    { concurrency: 5 },
  );
  for (const { run } of newestFirst(found.flat())) {
    if (!(yield* isRelease(run))) continue;
    const state: MobileSent = {
      runtimeVersion: null,
      released: run.head_sha,
      rolledBack: false,
      sent: [
        {
          version: (run.head_branch ?? run.head_sha).replace(/^v/, ""),
          commit: run.head_sha,
          updateGroup: null,
        },
      ],
    };
    return Option.some(state);
  }
  return Option.none<MobileSent>();
});

export const lastSent = Effect.fn("releaseMobile.lastSent")(
  function* (platform: MobilePlatform) {
    const name = `mobile-sent-${platform}`;
    const { artifacts, total_count } = yield* github(
      Artifacts,
      `actions/artifacts?name=${name}&per_page=100`,
    );
    for (const artifact of newestFirst(artifacts)) {
      if (artifact.workflow_run === null) continue;
      const run = yield* github(Run, `actions/runs/${artifact.workflow_run.id}`);
      if (!(yield* isRelease(run))) continue;
      if (artifact.expired) {
        return unknown(`the marker of the last mobile release (run ${run.id}) has expired.`);
      }
      return { known: true, state: yield* readMarker(name, run.id) } satisfies LastSent;
    }
    if (total_count > artifacts.length) {
      return unknown(`none of the ${artifacts.length} newest ${name} markers is from a release.`);
    }
    const legacy = yield* lastBuildWithoutUpdates(platform);
    return Option.match(legacy, {
      onNone: () => unknown("no earlier mobile release left a marker."),
      onSome: (state): LastSent => ({ known: true, state }),
    });
  },
  // Doubt never picks a build by itself.
  Effect.catch((error) =>
    Effect.succeed(
      // GitHub shows only the first line of an error.
      unknown(
        `the markers of earlier releases could not be read (${String(error).replaceAll(/\s+/g, " ")}).`,
      ),
    ),
  ),
);

const unknown = (reason: string): LastSent => ({ known: false, reason });

/** The files changed since `before` that can alter what the phone runs. */
const changedForPhones = Effect.fn("releaseMobile.changedForPhones")(function* (
  before: string,
  commit: string,
) {
  yield* commandOutput("git", ["fetch", "--quiet", "--depth=1", "origin", before]);
  const [files, oldLock, newLock] = yield* Effect.all([
    commandOutput("git", ["diff", "--name-only", "--no-renames", "-z", before, commit]),
    commandOutput("git", ["show", `${before}:pnpm-lock.yaml`]),
    commandOutput("git", ["show", `${commit}:pnpm-lock.yaml`]),
  ]);
  const sources = yield* Effect.try({
    try: () => ({ before: phoneSources(oldLock), after: phoneSources(newLock) }),
    catch: (cause) => new MobileReleaseStopped({ message: `Nothing was sent: ${String(cause)}` }),
  });
  return phoneChanges(files.split("\0").filter(Boolean), sources.before, sources.after);
});

const encodePlan = Schema.encodeEffect(Schema.fromJsonString(MobileReleasePlan));
const decodePlan = Schema.decodeEffect(Schema.fromJsonString(MobileReleasePlan));
const encodeSent = Schema.encodeEffect(Schema.fromJsonString(MobileSent));

export const plan = Effect.fn("releaseMobile.plan")(function* (options: {
  readonly platform: MobilePlatform;
  readonly request: MobileReleaseRequest;
  readonly version: string;
  readonly out: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const commit = yield* Config.NonEmptyString("GITHUB_SHA");
  const [runtimeVersion, last] = yield* Effect.all(
    [mobileRuntimeVersion(options.platform), lastSent(options.platform)],
    { concurrency: 2 },
  );
  const state = last.known ? last.state : null;
  const position: PlanInput["order"] =
    state === null || options.request === "rollback" ? null : yield* order(state.released, commit);
  const latest = state?.sent[0];
  const compare =
    options.request === "auto" && position !== "other" && state?.runtimeVersion === runtimeVersion;
  const changedSince = (before: string | undefined) =>
    compare && before !== undefined ? changedForPhones(before, commit) : Effect.succeed(null);
  const changes = yield* changedSince(latest?.commit);
  const sinceReleased = state?.rolledBack ? yield* changedSince(state.released) : changes;
  if (changes !== null) {
    yield* Console.log(`Changed for phones since v${latest?.version}: ${changes.length}`);
    for (const file of changes.slice(0, 50)) yield* Console.log(`  ${file}`);
  }
  const result = planMobileRelease({
    request: options.request,
    version: options.version,
    commit,
    runtimeVersion,
    last,
    order: position,
    phoneChanged: changes === null || changes.length > 0,
    changedSinceReleased: sinceReleased === null || sinceReleased.length > 0,
  });
  if (!result.ok) return yield* new MobileReleaseStopped({ message: result.error });

  const { action, onNewestBuildOnly, reason, rollbackGroup } = result.plan;
  yield* fs.writeFileString(options.out, yield* encodePlan(result.plan));
  // An update being taken back was published for the runtime version of its own build.
  const target = action === "rollback" ? (state?.runtimeVersion ?? runtimeVersion) : runtimeVersion;
  const outputs = {
    action,
    reason,
    "runtime-version": target,
    "rollback-group": rollbackGroup,
    "on-newest-build-only": onNewestBuildOnly,
  };
  yield* fs.writeFileString(
    yield* Config.NonEmptyString("GITHUB_OUTPUT"),
    Object.entries(outputs)
      .map(([name, value]) => `${name}=${value ?? ""}\n`)
      .join(""),
    { flag: "a" },
  );
  yield* Console.log(`${options.platform}: ${action} (${reason})`);
});

export const record = Effect.fn("releaseMobile.record")(function* (options: {
  readonly plan: string;
  readonly updateGroup: Option.Option<string>;
  readonly out: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const { action, next } = yield* decodePlan(yield* fs.readFileString(options.plan));
  const group = Option.getOrNull(options.updateGroup);
  if (action === "update" && !group) {
    return yield* new MobileReleaseStopped({ message: "The update sent has no group id." });
  }
  const sent =
    action === "update"
      ? next.sent.map((entry, index) => (index === 0 ? { ...entry, updateGroup: group } : entry))
      : next.sent;
  yield* fs.writeFileString(options.out, yield* encodeSent({ ...next, sent }));
});

const out = Flag.String("out").pipe(Flag.withDescription("File to write."));
const command = Command.make("release-mobile-plan").pipe(
  Command.withDescription("Choose and record what a release sends to phones."),
  Command.withSubcommands([
    Command.make(
      "plan",
      {
        platform: Argument.Literals("platform", MobilePlatform.literals),
        request: Flag.Literals("request", MobileReleaseRequest.literals),
        version: Flag.String("release"),
        out,
      },
      plan,
    ),
    Command.make(
      "record",
      {
        plan: Flag.String("plan"),
        updateGroup: Flag.String("update-group").pipe(Flag.optional),
        out,
      },
      record,
    ),
  ]),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    // One line GitHub shows on the run's page, with what to do.
    Effect.catchTags({
      MobileReleaseStopped: (error) =>
        Console.error(`::error::${error.message}`).pipe(
          Effect.andThen(Effect.sync(() => (process.exitCode = 1))),
        ),
    }),
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
