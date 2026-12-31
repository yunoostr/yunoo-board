import { assert, it } from "@effect/vitest";
import type {
  OrchestrationV2ShownTarget,
  Project,
  TerminalSummary,
  ThreadPullRequestLink,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import { ask, layerWorld, makeWorld, threadId } from "../design/designTools.testkit.ts";

const folder = "/work/project:app";
const terminal = (terminalId: string, label: string, thread = "own") =>
  ({
    threadId: threadId(thread),
    terminalId,
    label,
  }) as Partial<TerminalSummary> as TerminalSummary;

type World = ReturnType<typeof makeWorld>;
type Card = readonly [name: string, target: OrchestrationV2ShownTarget];
const cardsOf = (world: World) => world.cards.map(({ name, target }): Card => [name, target]);

it.effect("shows one thing of the bot's own thread at a time", () => {
  const world = makeWorld();
  const shown = () => {
    const cards = cardsOf(world);
    world.cards.length = 0;
    return cards;
  };
  return Effect.gen(function* () {
    world.files.add(`${folder}/docs/plan.md`).add("/etc/hosts");
    for (const file of ["docs/plan.md", `${folder}/docs/plan.md`]) {
      const answer = yield* ask("show", { file });
      assert.isFalse(answer.isError, answer.text);
    }
    const keys = world.cards.map(({ key }) => key);
    assert.equal(keys[0], keys[1]);
    const plan: Card = ["plan.md", { tool: "file", path: `${folder}/docs/plan.md` }];
    assert.deepEqual(shown(), [plan, plan]);

    yield* ask("show", { changes: true });
    assert.deepEqual(shown(), [["Changes", { tool: "changes" }]]);

    // Design is off here: the other tools still show.
    assert.isTrue((yield* ask("show", { design: "home" })).isError);
    for (const wrong of [{}, { changes: true, file: "docs/plan.md" }, { file: "docs/gone.md" }]) {
      const answer = yield* ask("show", wrong);
      assert.equal(answer.data.code, "invalid_request", answer.text);
    }
    assert.deepEqual(shown(), []);
  }).pipe(Effect.provide(layerWorld(world, false)));
});

it.effect("shows a file out of its folder only to a bot with full access", () => {
  const world = makeWorld();
  world.files.add("/etc/hosts").add(`${folder}/readme.md`);
  return Effect.gen(function* () {
    world.put("own", { runtimeMode: "approval-required" });
    for (const file of ["/etc/hosts", "../../etc/hosts"]) {
      assert.equal((yield* ask("show", { file })).data.code, "capability_denied");
    }
    assert.isFalse((yield* ask("show", { file: "readme.md" })).isError);
    world.put("own", { runtimeMode: "full-access" });
    assert.isFalse((yield* ask("show", { file: "/etc/hosts" })).isError);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("shows a terminal that is open in its thread, and names them when it is wrong", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    const none = yield* ask("show", { terminal: "dev" });
    assert.include(none.data.message, "No terminal is open");
    world.terminals.push(terminal("term-1", "Dev server"), terminal("term-9", "Theirs", "other"));
    yield* ask("show", { terminal: "dev server" });
    yield* ask("show", { terminal: "term-1" });
    assert.deepEqual(
      cardsOf(world),
      Array.from({ length: 2 }, (): Card => [
        "Dev server",
        { tool: "terminal", terminalId: "term-1" },
      ]),
    );
    const theirs = yield* ask("show", { terminal: "term-9" });
    assert.isTrue(theirs.isError);
    assert.include(theirs.data.message, "term-1 (Dev server)");
    assert.notInclude(theirs.data.message, "Theirs");
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("shows a pull request of its project or of its thread, and no other", () => {
  const world = makeWorld();
  world.project = {
    repositoryIdentity: {
      canonicalKey: "github.com/shop/app",
      provider: "github",
      owner: "shop",
      name: "app",
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: "https://github.com/shop/app.git",
      },
    },
  } as Partial<Project>;
  const asked: Array<number> = [];
  world.pullRequests = {
    summary: ((input: { readonly number: number }) => {
      asked.push(input.number);
      return Effect.succeed({ title: "Add a cart" });
    }) as never,
  };
  const link = {
    host: "github.com",
    repository: "other/tool",
    number: 4,
    url: "https://github.com/other/tool/pull/4",
    snapshot: { title: "Fix the tool" },
  } as ThreadPullRequestLink;
  return Effect.gen(function* () {
    world.put("own", { pullRequests: [link] });
    for (const pullRequest of ["12", "#12", "https://github.com/shop/app/pull/12", link.url]) {
      const answer = yield* ask("show", { pullRequest });
      assert.isFalse(answer.isError, answer.text);
    }
    const cart = "https://github.com/shop/app/pull/12";
    assert.deepEqual(cardsOf(world), [
      ...Array.from({ length: 3 }, (): Card => [
        "#12 Add a cart",
        { tool: "pull-request", url: cart },
      ]),
      ["#4 Fix the tool", { tool: "pull-request", url: link.url }],
    ]);
    assert.deepEqual(asked, [12, 12, 12]);
    const theirs = yield* ask("show", { pullRequest: "https://github.com/other/tool/pull/5" });
    assert.equal(theirs.data.code, "capability_denied");
    assert.isTrue((yield* ask("show", { pullRequest: "the last one" })).isError);
    assert.equal(world.cards.length, 4);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("shows nothing once the turn of the bot is over", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    world.put("own", { activeRunId: null });
    assert.isTrue((yield* ask("show", { changes: true })).isError);
    assert.deepEqual(world.cards, []);
  }).pipe(Effect.provide(layerWorld(world)));
});
