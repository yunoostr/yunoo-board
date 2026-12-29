// @effect-diagnostics globalFetchInEffect:off - The stand-in service is a real one.
import { assert, it } from "@effect/vitest";
import { BOTS_SIGN_IN_ERROR_CODES, BOTS_SIGN_IN_INSTANCE_IDS } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import { isOver, isWaiting, machine, provided, until } from "./BotSignIn.testkit.ts";

const TOKEN = `sk-ant-oat01-${"fake".repeat(10)}`;

const claudeId = BOTS_SIGN_IN_INSTANCE_IDS.claude;

it.live("signs the bots in to Claude Code with the page's code, in their home alone", () =>
  Effect.gen(function* () {
    const { fs, path, home, commands, signIns, controller, service } = yield* machine;
    yield* service;
    const auth = controller(claudeId)!;
    assert.equal(yield* signIns.state("claude"), "notConnected");
    assert.deepInclude(yield* signIns.refusal("claude"), { code: BOTS_SIGN_IN_ERROR_CODES.claude });

    // A code the service refuses, then a good one. "server" would wait for a browser here.
    for (const [code, phase] of [
      ["BAD-CODE", "failed"],
      ["GOOD-CODE", "succeeded"],
    ] as const) {
      yield* auth.start("owner", undefined, undefined, undefined, "server");
      const { flowId, interaction } = yield* until(auth.subscribe("owner"), isWaiting);
      assert.deepInclude(interaction, { type: "browser", acceptsCallback: true });
      // Another device sees that a sign-in goes on, and nothing to finish it with.
      const seen = yield* until(auth.subscribe("another"), () => true);
      assert.deepInclude(seen, { interaction: null, authorizationUrl: null, flowId: null });
      yield* auth.complete("owner", { flowId: flowId!, callbackUrl: code });
      const end = yield* until(auth.subscribe("owner"), isOver);
      assert.equal(end.phase, phase);
      assert.notInclude(JSON.stringify(end), code);
    }
    assert.isTrue(yield* fs.exists(path.join(home, ".claude/.credentials.json")));
    assert.equal(yield* signIns.state("claude"), "connected");
    assert.isUndefined(yield* signIns.refusal("claude"));
    // What follows the script, whose own words name the owner.
    const given = commands.map((command) => command.split(" yunoo-bot ").at(-1));
    assert.notMatch(given.join("\n"), /GOOD-CODE|FAKE-SECRET|owner/);

    // A turn found it refused: it no longer lets turns start, a restart included, until the bots
    // sign in again.
    const files = signIns.files("claude");
    yield* signIns.failed("claude", files);
    assert.equal(yield* signIns.state("claude"), "expired");
    assert.match((yield* signIns.refusal("claude"))!.message, /has expired/);
    // Signed in again from a terminal, which tells the server nothing: the next turn finds out.
    yield* fs.writeFileString(path.join(home, ".claude/.credentials.json"), "another sign-in");
    assert.isUndefined(yield* signIns.refusal("claude"));
    assert.equal(yield* signIns.state("claude"), "connected");
    // An agent still on the earlier sign-in says nothing of this one.
    yield* signIns.failed("claude", files);
    assert.equal(yield* signIns.state("claude"), "connected");

    yield* auth.logout(Effect.void);
    assert.equal(yield* signIns.state("claude"), "notConnected");
  }).pipe(Effect.scoped, provided),
);

it.live("signs the bots in to Claude Code with a token, which shows nowhere", () =>
  Effect.gen(function* () {
    const { fs, path, home, commands, signIns, controller, service } = yield* machine;
    yield* service;
    const auth = controller(claudeId)!;
    const file = path.join(home, ".claude/yunoo-oauth-token");
    const answer = Effect.fnUntraced(function* (token: string) {
      const { flowId, interaction } = yield* until(auth.subscribe("owner"), isWaiting);
      return yield* auth.respond!("owner", {
        instanceId: claudeId,
        flowId: flowId!,
        interactionId: interaction!.id,
        response: { type: "credentials", values: { token } },
      });
    });
    yield* auth.start("owner", undefined, "token");
    const refused = yield* Effect.flip(answer("not-a-token"));
    assert.match(refused.message, /starts with sk-ant-oat/);
    assert.notInclude(JSON.stringify(refused), "not-a-token");
    // As a terminal wraps it.
    yield* answer(`${TOKEN.slice(0, 30)}\n${TOKEN.slice(30)}`);
    const end = yield* until(auth.subscribe("owner"), isOver);
    assert.equal(end.phase, "succeeded");
    assert.equal(yield* fs.readFileString(file), TOKEN);
    assert.equal((yield* fs.stat(file)).mode & 0o777, 0o600);
    assert.equal(yield* signIns.state("claude"), "connected");
    assert.notInclude(commands.join("\n") + JSON.stringify(end), "sk-ant");

    // Signing in with an account replaces it: the agent would go on using the token.
    yield* auth.start("owner");
    const { flowId } = yield* until(auth.subscribe("owner"), isWaiting);
    yield* auth.complete("owner", { flowId: flowId!, callbackUrl: "GOOD-CODE" });
    yield* until(auth.subscribe("owner"), (state) => state.phase === "succeeded");
    assert.isFalse(yield* fs.exists(file));
    assert.equal(yield* signIns.state("claude"), "connected");
  }).pipe(Effect.scoped, provided),
);

it.live("signs the bots in to Codex with a device code, and out", () =>
  Effect.gen(function* () {
    const { fs, path, home, signIns, controller, service } = yield* machine;
    const address = yield* service;
    const auth = controller(BOTS_SIGN_IN_INSTANCE_IDS.codex)!;
    assert.equal(yield* signIns.state("codex"), "notConnected");
    yield* auth.start("owner");
    const { interaction } = yield* until(auth.subscribe("owner"), isWaiting);
    assert.deepInclude(interaction, { type: "deviceCode", userCode: "TRIAL-CODE" });
    yield* Effect.promise(() => fetch(`${address}/approve`));
    const end = yield* until(auth.subscribe("owner"), isOver);
    assert.equal(end.phase, "succeeded");
    assert.equal(yield* signIns.state("codex"), "connected");
    yield* auth.logout(Effect.void);
    assert.isFalse(yield* fs.exists(path.join(home, ".codex/auth.json")));
    assert.equal(yield* signIns.state("codex"), "notConnected");
  }).pipe(Effect.scoped, provided),
);

it.live("starts nothing while protection is off, and leaves no program behind a cancel", () =>
  Effect.gen(function* () {
    const { commands, protect, controller } = yield* machine;
    const auth = controller(claudeId)!;
    yield* auth.start("owner");
    const { flowId } = yield* until(auth.subscribe("owner"), isWaiting);
    const run = /YUNOO_BOT_RUN=(\S+)/.exec(commands.join("\n"))![1]!;
    yield* auth.cancel("owner", flowId!);
    yield* until(auth.subscribe("owner"), ({ phase }) => phase === "cancelled");
    assert.isTrue(commands.some((command) => command.endsWith(`${run} plain`)));

    yield* protect(false);
    commands.length = 0;
    const refused = yield* Effect.flip(auth.start("owner"));
    assert.match(refused.message, /Protection is off/);
    yield* Effect.flip(auth.logout(Effect.void));
    assert.deepStrictEqual(commands, []);
  }).pipe(Effect.scoped, provided),
);
