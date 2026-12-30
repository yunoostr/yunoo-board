// @effect-diagnostics globalFetchInEffect:off - The stand-in service is a real one.
import { assert, it } from "@effect/vitest";
import { BOTS_GITHUB_SIGN_IN_INSTANCE_ID } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as ChildProcess from "effect/process/ChildProcess";

import { isOver, isWaiting, machine, provided, until } from "./BotSignIn.testkit.ts";
import { BOT_LAUNCH_SCRIPT } from "./scripts.ts";
import { asBots } from "./system.ts";

const instanceId = BOTS_GITHUB_SIGN_IN_INSTANCE_ID;
/** The one the stand-in takes, and one it doesn't. */
const TOKEN = `github_pat_${"FAKEKEY".repeat(5)}`;
const DEAD_TOKEN = `github_pat_${"FAKEDEAD".repeat(5)}`;
const KEYS = /gho_|github_pat_|FAKEKEY|FAKEDEAD/;

/** A machine with GitHub, and what a bot's agent does there: `sh` runs as one, launched as one. */
const world = Effect.gen(function* () {
  const all = yield* machine;
  const { address, repository } = yield* all.gitHub;
  const auth = all.controller(instanceId)!;
  const sh = (script: string) =>
    all.spawner.string(
      ChildProcess.make(
        "sudo",
        asBots("yunoo-bots", BOT_LAUNCH_SCRIPT, [
          "yunoo-bot-test-thread",
          "plain",
          "/usr/local/bin:/usr/bin:/bin",
          "",
          "/bin/sh",
          "-c",
          `exec 2>&1; cd; ${script}`,
        ]).args,
      ),
    );
  const signIn = Effect.gen(function* () {
    yield* auth.start("owner");
    const { interaction } = yield* until(auth.subscribe("owner"), isWaiting);
    assert.deepInclude(interaction, {
      type: "deviceCode",
      url: "https://github.com/login/device",
      userCode: "TRIA-L123",
    });
    yield* Effect.promise(() => fetch(`${address}/approve`));
    return yield* until(auth.subscribe("owner"), isOver);
  });
  const giveToken = Effect.fnUntraced(function* (token: string) {
    yield* auth.start("owner", undefined, "token");
    const { flowId, interaction } = yield* until(auth.subscribe("owner"), isWaiting);
    yield* auth.respond!("owner", {
      instanceId,
      flowId: flowId!,
      interactionId: interaction!.id,
      response: { type: "credentials", values: { token } },
    });
    return yield* until(auth.subscribe("owner"), isOver);
  });
  const userStatus = (key: string) =>
    Effect.promise(async () => {
      const headers = { authorization: `Bearer ${key}` };
      return (await fetch(`${address}/user`, { headers })).status;
    });
  const end = (key: string) =>
    Effect.promise(() =>
      fetch(`${address}/token`, { method: "DELETE", headers: { authorization: `Bearer ${key}` } }),
    );
  const cut = Effect.promise(() => fetch(`${address}/down`));
  /** The key in the bots' home, or an empty text. */
  const key = sh("gh auth token || true").pipe(
    Effect.map((said) => (KEYS.test(said) ? said.trim() : "")),
  );
  const hosts = all.path.join(all.home, ".config/gh/hosts.yml");
  const record = all.fs.readFileString(all.path.join(all.stateDir, "bot-github-keys.json"));
  /** Runs `signingIn` while its key leaves the bots' account as soon as gh keeps it there. */
  const losing = <A, E, R>(signingIn: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const gh = all.path.join(all.bin, "gh");
      const kept = all.path.join(all.root, "kept");
      yield* all.fs.makeDirectory(kept);
      yield* all.fs.rename(gh, `${kept}/gh`);
      const script = `#!/bin/sh\n"${kept}/gh" "$@" || exit\n[ "$2" != login ] || rm -f "${hosts}"\n`;
      yield* all.fs.writeFileString(gh, script, { mode: 0o755 });
      const done = yield* signingIn;
      yield* all.fs.rename(`${kept}/gh`, gh);
      return done;
    });
  return {
    ...all,
    auth,
    repository,
    sh,
    signIn,
    giveToken,
    userStatus,
    end,
    cut,
    key,
    hosts,
    record,
    losing,
  };
});

const COMMIT = "git commit -q --allow-empty -m work";

it.live("signs the bots in with the browser, and an open thread out at once", () =>
  Effect.gen(function* () {
    const { fs, path, home, auth, commands, sh, signIn, signIns, key, ...rest } = yield* world;
    assert.deepStrictEqual(yield* signIns.gitHub, { signIn: "notConnected", login: null });
    assert.include(
      yield* sh("git ls-remote https://github.com/trial/repo.git"),
      "The owner gives it with: yunoo protect login github",
    );

    assert.equal((yield* signIn).phase, "succeeded");
    assert.deepStrictEqual(yield* signIns.gitHub, { signIn: "connected", login: "trial-bots" });
    const file = path.join(home, ".config/gh/hosts.yml");
    assert.equal((yield* fs.stat(file)).mode & 0o777, 0o600);
    const given = yield* key;
    assert.equal(yield* rest.userStatus(given), 200);

    // By either ssh address, by https, and gh; the project's own settings don't change.
    const said = yield* sh(
      [
        "git init -q -b main work && cd work",
        COMMIT,
        "git remote add origin git@github.com:trial/repo.git",
        "git push -q origin main:one && git fetch origin && gh api user",
        "git push -q ssh://git@github.com/trial/repo.git main:two",
        "git push -q https://github.com/trial/repo.git main:three",
        "git log -1 --format='%an <%ae>|%cn'",
        // A name set in the project wins.
        "git config user.email own@example.invalid && git config user.name Own",
        COMMIT,
        "git log -1 --format='%an <%ae>'",
        "cat .git/config",
      ].join("; "),
    );
    assert.include(said, "Trial Bots <42+trial-bots@users.noreply.github.com>|Trial Bots");
    assert.include(said, "Own <own@example.invalid>");
    assert.include(said, "url = git@github.com:trial/repo.git");
    assert.notMatch(said, KEYS);
    assert.notInclude(said, "PRIVATE-MAIL");
    assert.deepStrictEqual(
      (yield* fs.readDirectory(path.join(rest.repository, "refs/heads"))).toSorted(),
      ["one", "three", "two"],
    );

    // Elsewhere, or by a name of the owner's own: no push, and why.
    for (const address of ["git@gitlab.com:a/b.git", "work-github:a/b.git"]) {
      assert.include(yield* sh(`cd work; git push ${address} main`), "only at github.com");
    }

    // A thread that pushed, and goes on once the owner took the key back.
    yield* sh("mkfifo ~/pushed ~/out");
    const thread = yield* sh(
      `cd work; git push -q origin main:open; echo >~/pushed; read _ <~/out; ${COMMIT}; git push origin main:late`,
    ).pipe(Effect.forkScoped);
    yield* sh("read _ <~/pushed");
    assert.isTrue(yield* fs.exists(path.join(rest.repository, "refs/heads/open")));
    const out = yield* auth.logout(Effect.void);
    yield* sh("echo >~/out");
    assert.equal(
      out.message,
      "The bots are signed out of GitHub, and GitHub no longer takes their key.",
    );
    assert.include(yield* Fiber.join(thread), "The bots have no sign-in to GitHub that works");
    assert.isFalse(yield* fs.exists(path.join(rest.repository, "refs/heads/late")));
    assert.equal(yield* rest.userStatus(given), 401);
    assert.isFalse(yield* fs.exists(file));
    assert.deepStrictEqual(yield* signIns.gitHub, { signIn: "notConnected", login: null });
    assert.notMatch(commands.join("\n").replaceAll(BOT_LAUNCH_SCRIPT, ""), /FAKEKEY/);
    assert.notMatch(JSON.stringify(out), KEYS);
  }).pipe(Effect.scoped, provided),
);

it.live("takes a token for chosen repositories, and has GitHub revoke it", () =>
  Effect.gen(function* () {
    const { auth, commands, giveToken, key, record, signIns, userStatus } = yield* world;
    const wrongKind = yield* Effect.flip(giveToken("ghp_FAKEKEY"));
    assert.include(wrongKind.message, "starts with github_pat_");
    assert.notInclude(JSON.stringify(wrongKind), "FAKEKEY");
    const { flowId } = yield* until(auth.subscribe("owner"), isWaiting);
    yield* auth.cancel("owner", flowId!);

    const refused = yield* giveToken(DEAD_TOKEN);
    assert.equal(refused.phase, "failed");
    assert.include(refused.message, "GitHub refused this token");
    assert.equal(yield* record, '{"keys":[]}');
    assert.equal(yield* key, "");

    const taken = yield* giveToken(`${TOKEN}\n`);
    assert.equal(taken.phase, "succeeded");
    assert.equal(yield* key, TOKEN);
    assert.deepStrictEqual(yield* signIns.gitHub, { signIn: "connected", login: "trial-bots" });
    // One key at a time: another would leave this one working, out of reach.
    yield* auth.start("owner");
    const again = yield* until(auth.subscribe("owner"), isOver);
    assert.include(again.message, "already signed in to GitHub as trial-bots");
    assert.equal(yield* key, TOKEN);

    const out = yield* auth.logout(Effect.void);
    assert.include(out.message, "GitHub no longer takes their key");
    assert.deepEqual(out.gitHubKeysLeft, []);
    assert.equal(yield* key, "");
    assert.equal(yield* userStatus(TOKEN), 401);
    assert.include((yield* auth.logout(Effect.void)).message, "have no sign-in to GitHub");
    assert.notMatch(commands.join("\n") + JSON.stringify([refused, taken, again, out]), /FAKE/);
  }).pipe(Effect.scoped, provided),
);

it.live("says a token may still work when GitHub doesn't revoke it, and keeps nothing", () =>
  Effect.gen(function* () {
    const { auth, cut, giveToken, key, userStatus } = yield* world;
    yield* giveToken(TOKEN);
    yield* cut;
    const { gitHubKeysLeft, message } = yield* auth.logout(Effect.void);
    assert.deepEqual(gitHubKeysLeft, ["token"]);
    assert.include(message, "did not confirm");
    assert.include(message, "https://github.com/settings/personal-access-tokens");
    assert.equal(yield* key, "");
    assert.equal(yield* userStatus(TOKEN), 200);
  }).pipe(Effect.scoped, provided),
);

const APPLICATIONS = "https://github.com/settings/applications";
const TOKENS = "https://github.com/settings/personal-access-tokens";
const ENDED = "GitHub no longer takes their key";

it.live("doesn't say the key it gave has ended when another took its place", () =>
  Effect.gen(function* () {
    const { auth, fs, hosts, key, signIn, stateDir, path, userStatus } = yield* world;
    yield* signIn;
    const given = yield* key;
    const record = yield* fs.readFileString(path.join(stateDir, "bot-github-keys.json"));
    assert.notMatch(record, KEYS);
    yield* fs.writeFileString(hosts, `github.com:\n    oauth_token: ${TOKEN}\n`);
    const { message } = yield* auth.logout(Effect.void);
    assert.equal(yield* userStatus(TOKEN), 401);
    assert.equal(yield* userStatus(given), 200);
    assert.notInclude(message, ENDED);
    assert.include(message, "may still work");
    assert.include(message, APPLICATIONS);
    // Nor later, even once the key of another sign-in has ended.
    assert.equal((yield* signIn).phase, "succeeded");
    const later = yield* auth.logout(Effect.void);
    assert.notInclude(later.message, ENDED);
    assert.include(later.message, APPLICATIONS);
  }).pipe(Effect.scoped, provided),
);

it.live("nor when it was deleted from the bots' account", () =>
  Effect.gen(function* () {
    const { auth, fs, giveToken, hosts, userStatus } = yield* world;
    yield* giveToken(TOKEN);
    yield* fs.remove(hosts);
    const { message } = yield* auth.logout(Effect.void);
    assert.equal(yield* userStatus(TOKEN), 200);
    assert.include(message, "may still work");
    assert.include(message, TOKENS);
  }).pipe(Effect.scoped, provided),
);

it.live("nor when a token was gone before the sign-in ended", () =>
  Effect.gen(function* () {
    const { auth, giveToken, losing, signIn, userStatus } = yield* world;
    assert.equal((yield* losing(giveToken(TOKEN))).phase, "failed");
    assert.equal((yield* signIn).phase, "succeeded");
    const { message } = yield* auth.logout(Effect.void);
    assert.equal(yield* userStatus(TOKEN), 200);
    assert.notInclude(message, ENDED);
    assert.include(message, "may still work");
    assert.include(message, TOKENS);
  }).pipe(Effect.scoped, provided),
);

it.live("nor when a browser sign-in's key was", () =>
  Effect.gen(function* () {
    const { auth, losing, signIn } = yield* world;
    assert.equal((yield* losing(signIn)).phase, "failed");
    assert.equal((yield* signIn).phase, "succeeded");
    const { message } = yield* auth.logout(Effect.void);
    assert.notInclude(message, ENDED);
    assert.include(message, "may still work");
    assert.include(message, APPLICATIONS);
  }).pipe(Effect.scoped, provided),
);

it.live("gives no token it can't note", () =>
  Effect.gen(function* () {
    const { commands, fs, giveToken, key, path, stateDir } = yield* world;
    yield* fs.makeDirectory(path.join(stateDir, "bot-github-keys.json.new"));
    const { phase, message } = yield* giveToken(TOKEN);
    assert.equal(phase, "failed");
    assert.include(message, "did not give it to the bots");
    assert.isFalse(commands.some((command) => command.includes("yunoo-bot token ")));
    assert.equal(yield* key, "");
  }).pipe(Effect.scoped, provided),
);

it.live("nor without a record of the key it gave, or with one it can't read", () =>
  Effect.gen(function* () {
    const { auth, fs, key, path, signIn, stateDir, userStatus } = yield* world;
    const record = path.join(stateDir, "bot-github-keys.json");
    for (const lose of [fs.remove(record), fs.writeFileString(record, "{")]) {
      yield* signIn;
      const given = yield* key;
      yield* lose;
      const { gitHubKeysLeft, message } = yield* auth.logout(Effect.void);
      assert.deepEqual(gitHubKeysLeft, ["account", "token"]);
      assert.equal(yield* userStatus(given), 401);
      assert.notInclude(message, ENDED);
      assert.include(message, APPLICATIONS);
      assert.include(message, TOKENS);
    }
  }).pipe(Effect.scoped, provided),
);

it.live("says the same of a browser sign-in's key", () =>
  Effect.gen(function* () {
    const { auth, cut, key, signIn, signIns, userStatus } = yield* world;
    yield* signIn;
    const given = yield* key;
    yield* cut;
    const { gitHubKeysLeft, message } = yield* auth.logout(Effect.void);
    assert.deepEqual(gitHubKeysLeft, ["account"]);
    assert.include(message, "did not confirm");
    assert.include(message, "https://github.com/settings/applications");
    assert.equal(yield* key, "");
    assert.equal(yield* userStatus(given), 200);
    assert.equal((yield* signIns.gitHub).signIn, "notConnected");
  }).pipe(Effect.scoped, provided),
);

it.live("says a key GitHub ended by itself has expired, and takes another", () =>
  Effect.gen(function* () {
    const { auth, end, fs, path, home, key, signIn, signIns } = yield* world;
    const file = path.join(home, ".config/gh/hosts.yml");
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, `github.com:\n    oauth_token: ${DEAD_TOKEN}\n`);
    assert.deepStrictEqual(yield* signIns.gitHub, { signIn: "expired", login: null });
    assert.equal((yield* signIn).phase, "succeeded");
    assert.equal((yield* signIns.gitHub).signIn, "connected");
    assert.match(yield* key, /^gho_/);
    // One it gave, that expired since, doesn't cast doubt on the next.
    yield* end(yield* key);
    assert.equal((yield* signIn).phase, "succeeded");
    assert.include((yield* auth.logout(Effect.void)).message, ENDED);
  }).pipe(Effect.scoped, provided),
);

it.live("starts nothing while protection is off", () =>
  Effect.gen(function* () {
    const { auth, commands, protect } = yield* world;
    yield* protect(false);
    commands.length = 0;
    assert.match((yield* Effect.flip(auth.start("owner"))).message, /Protection is off/);
    yield* Effect.flip(auth.logout(Effect.void));
    assert.deepStrictEqual(commands, []);
  }).pipe(Effect.scoped, provided),
);
