import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as ServerConfig from "../config.ts";
import { makeGitVcsDriverCore } from "./GitVcsDriverCore.ts";
import { pullRequestSourceKey, startsFromOutsidePullRequest } from "./outsidePullRequest.ts";

const layerTest = ServerConfig.layerTest(process.cwd(), { prefix: "outside-pr-" }).pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

/** A repository on `topic`, whose pull request was recorded as `source`. */
const makeRepository = Effect.fn(function* (source: string | null) {
  const fileSystem = yield* FileSystem.FileSystem;
  const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "outside-pr-" });
  const delegate = yield* ChildProcessSpawner.ChildProcessSpawner;
  let beforeMove: Effect.Effect<void> = Effect.void;
  const driver = yield* makeGitVcsDriverCore().pipe(
    Effect.provideService(
      ChildProcessSpawner.ChildProcessSpawner,
      ChildProcessSpawner.make((command) =>
        ChildProcess.isStandardCommand(command) && command.args.includes("-m")
          ? beforeMove.pipe(Effect.andThen(delegate.spawn(command)))
          : delegate.spawn(command),
      ),
    ),
  );
  const git = (...args: ReadonlyArray<string>) =>
    driver
      .execute({ operation: "outside-pull-request-test", cwd, args })
      .pipe(Effect.map((result) => result.stdout.trim()));
  yield* git("init", "-b", "topic");
  yield* git("config", "user.name", "Test");
  yield* git("config", "user.email", "test@example.test");
  yield* git("commit", "--allow-empty", "--message=initial");
  if (source !== null) yield* git("config", pullRequestSourceKey("topic"), source);
  return {
    cwd,
    driver,
    git,
    recorded: (branch: string) =>
      driver
        .execute({
          operation: "outside-pull-request-test",
          cwd,
          args: ["config", "--get-all", pullRequestSourceKey(branch)],
          allowNonZeroExit: true,
        })
        .pipe(Effect.map((result) => result.stdout.trim())),
    whenMoving: (effect: Effect.Effect<void>) => {
      beforeMove = effect;
    },
  };
});

const sources = [
  { source: "outside", isOutside: true },
  { source: "repository", isOutside: false },
  { source: null, isOutside: false },
] as const;

describe("the source of a branch that is being renamed", () => {
  it.effect.each(sources)(
    "is known once the checkout is on the new name ($source)",
    ({ source, isOutside }) =>
      Effect.gen(function* () {
        const { cwd, driver, git, recorded, whenMoving } = yield* makeRepository(source);
        const seen: boolean[] = [];
        // Where `git branch -m` stands between its two steps: new name out, config not moved.
        whenMoving(
          Effect.gen(function* () {
            yield* git("update-ref", "refs/heads/renamed", "HEAD");
            yield* git("symbolic-ref", "HEAD", "refs/heads/renamed");
            seen.push(yield* startsFromOutsidePullRequest(driver, cwd, ["HEAD"]));
            yield* git("symbolic-ref", "HEAD", "refs/heads/topic");
            yield* git("update-ref", "-d", "refs/heads/renamed");
          }).pipe(Effect.orDie),
        );
        yield* driver.renameBranch({ cwd, oldBranch: "topic", newBranch: "renamed" });
        assert.deepEqual(seen, [isOutside]);
        assert.equal(yield* git("branch", "--show-current"), "renamed");
        assert.equal(yield* recorded("renamed"), source ?? "");
        assert.equal(yield* recorded("topic"), "");
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect.each(sources)(
    "is known when the rename lands after the old name was read ($source)",
    ({ source, isOutside }) =>
      Effect.gen(function* () {
        const { cwd, driver } = yield* makeRepository(source);
        let renamed = false;
        const readCurrentBranch = Effect.fnUntraced(function* (at: string) {
          const branch = yield* driver.readCurrentBranch(at);
          if (!renamed) {
            renamed = true;
            yield* driver.renameBranch({ cwd, oldBranch: "topic", newBranch: "renamed" });
          }
          return branch;
        });
        assert.equal(
          yield* startsFromOutsidePullRequest({ ...driver, readCurrentBranch }, cwd, ["HEAD"]),
          isOutside,
        );
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect.each([{ before: null }, { before: "repository" }, { before: "outside" }])(
    "leaves the record of a name it could not take ($before)",
    ({ before }) =>
      Effect.gen(function* () {
        const { cwd, driver, git, recorded } = yield* makeRepository("outside");
        yield* git("branch", "taken");
        if (before !== null) yield* git("config", pullRequestSourceKey("taken"), before);
        const exit = yield* driver
          .renameBranch({ cwd, oldBranch: "topic", newBranch: "taken", exactName: true })
          .pipe(Effect.exit);
        assert.equal(exit._tag, "Failure");
        assert.equal(yield* recorded("taken"), before ?? "");
        assert.equal(yield* recorded("topic"), "outside");
      }).pipe(Effect.provide(layerTest)),
  );
});
