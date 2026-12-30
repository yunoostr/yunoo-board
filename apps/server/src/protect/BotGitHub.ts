// @effect-diagnostics nodeBuiltinImport:off - Hashes the keys the bots are given.
/**
 * The bots' own sign-in to GitHub, one for all of them. The key is in one place, gh's in the bots'
 * home, where git and gh ask for it each time: taking it back reaches threads already open. Yunoo
 * says a key has ended only when GitHub refuses it here and it is the one the owner gave.
 */
import * as NodeCrypto from "node:crypto";

import {
  type BotsSignIn,
  BOTS_GITHUB_ENDED,
  BOTS_GITHUB_KEY_PAGES,
  BOTS_GITHUB_NO_KEY,
  BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
  GitHubKeyKind,
  type ProviderAuthMethod,
  ProviderSetupError,
} from "@yunoo/contracts";
import type { ProviderAuthController } from "@yunoo/provider-core/server/auth";
import * as ProviderAuthFlow from "@yunoo/provider-core/server/providerAuthFlow";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import type * as ProcessRunner from "../processRunner.ts";
import { BOT_GITHUB_SCRIPT, BOT_STOP_SCRIPT, BOTS_PATH, onWindows } from "./scripts.ts";
import { asBots } from "./system.ts";

const API = "https://api.github.com";
/** GitHub's page for the code gh shows; never the address gh prints. */
const DEVICE_PAGE = "https://github.com/login/device";
const DEVICE_CODE = /one-time code: ([A-Z0-9]{4}-[A-Z0-9]{4})\b/;
/** What GitHub calls a fine-grained token: for chosen repositories, with chosen rights. */
const FINE_GRAINED = /^github_pat_\w{20,300}$/;

/** What a browser sign-in lets the bots do; said before it starts. */
export const GITHUB_ACCOUNT_RIGHTS =
  "Bots will be able to read and write every repository this account can, private ones included, write its gists, and read which organizations and teams it is in. GitHub CLI can't ask for less.";
export const GITHUB_TOKEN_HELP =
  "For chosen repositories only, use a fine-grained token instead: at https://github.com/settings/personal-access-tokens/new, choose the repositories, then give read and write access to Contents and Pull requests.";

export const BROWSER_METHOD = "browser";
export const TOKEN_METHOD = "token";
const METHODS: ReadonlyArray<ProviderAuthMethod> = [
  {
    id: BROWSER_METHOD,
    name: "GitHub account",
    description: GITHUB_ACCOUNT_RIGHTS,
    type: "agent",
  },
  {
    id: TOKEN_METHOD,
    name: "Fine-grained token",
    description: GITHUB_TOKEN_HELP,
    type: "credentials",
  },
];

type Runner = ProcessRunner.ProcessRunner["Service"];

/** The last line the script prints; none when it did not run to its end. */
const ask = (runner: Runner, account: string, action: "state" | "key" | "logout" | "forget") =>
  // On Windows, Yunoo doesn't sign the bots in to GitHub yet.
  onWindows
    ? Effect.succeedSome("out")
    : runner
        .run({ ...asBots(account, BOT_GITHUB_SCRIPT, [action, BOTS_PATH]), timeout: "2 minutes" })
        .pipe(
          // Neither the output nor the cause goes further: a key may stand in them.
          Effect.option,
          Effect.map(Option.filter(({ code }) => code === 0)),
          Effect.map(Option.map(({ stdout }) => stdout.trim().split("\n").at(-1) ?? "")),
        );

export interface GitHubSignIn {
  readonly signIn: BotsSignIn;
  /** The GitHub account the bots work with, once connected. */
  readonly login: string | null;
}
const SIGNED_IN = /^in (\S+)$/;
const signInOf = (said: string): GitHubSignIn => {
  const login = SIGNED_IN.exec(said)?.[1];
  if (login !== undefined) return { signIn: "connected", login };
  return {
    signIn: said === "out" ? "notConnected" : said === "refused" ? "expired" : "unknown",
    login: null,
  };
};

/** Whether the bots are signed in to GitHub, asked of GitHub at most once a minute. */
export const makeGitHubState = Effect.fn("protect.makeGitHubState")(function* (
  runner: Runner,
  account: Effect.Effect<string | undefined>,
) {
  const asking = yield* Semaphore.make(1);
  let known: { readonly at: number; readonly answer: GitHubSignIn } | undefined;
  return {
    state: asking.withPermit(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        if (known !== undefined && now - known.at < Duration.toMillis("1 minute")) {
          return known.answer;
        }
        const user = yield* account;
        const said = user === undefined ? Option.none() : yield* ask(runner, user, "state");
        const answer = signInOf(Option.getOrElse(said, () => "silent"));
        known = { at: now, answer };
        return answer;
      }),
    ),
    /** The last answer however old, without asking; undefined before the first. */
    last: Effect.sync(() => known?.answer),
    changed: Effect.sync(() => {
      known = undefined;
    }),
  };
});

const GivenKey = Schema.Struct({
  sha256: Schema.String,
  /** How it was given: which page of GitHub ends it. */
  kind: GitHubKeyKind,
});
type GivenKey = typeof GivenKey.Type;
const KeyRecord = Schema.fromJsonString(Schema.Struct({ keys: Schema.Array(GivenKey) }));
const decodeKeyRecord = Schema.decodeEffect(KeyRecord);
const encodeKeyRecord = Schema.encodeEffect(KeyRecord);
/** In the owner's state folder, where bots can't write. */
export const GITHUB_KEYS_FILE = "bot-github-keys.json";
/** Stands for a key of a browser sign-in that was gone before Yunoo could note it. */
const UNSEEN: GivenKey = { sha256: "unseen", kind: "account" };
/** Stands for a record that can't be read: a key of either kind may have been given. */
const UNREADABLE: ReadonlyArray<GivenKey> = [
  { sha256: "unreadable", kind: "account" },
  { sha256: "unreadable", kind: "token" },
];

/**
 * The keys the bots were given that GitHub isn't known to refuse yet: a hash of each, never the key.
 * `read` gives null for no file.
 */
export const makeGitHubKeys = <E1, E2>(file: {
  readonly read: Effect.Effect<string | null, E1>;
  readonly write: (text: string) => Effect.Effect<void, E2>;
}) => ({
  read: file.read.pipe(
    Effect.flatMap((text) =>
      text === null
        ? Effect.succeed([])
        : decodeKeyRecord(text).pipe(Effect.map(({ keys }) => keys)),
    ),
    Effect.orElseSucceed(() => UNREADABLE),
  ),
  /** Whether it did. */
  write: (keys: ReadonlyArray<GivenKey>) =>
    encodeKeyRecord({ keys }).pipe(
      Effect.flatMap(file.write),
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    ),
});
interface GitHubKeys {
  readonly read: Effect.Effect<ReadonlyArray<GivenKey>>;
  readonly write: (keys: ReadonlyArray<GivenKey>) => Effect.Effect<boolean>;
}

/** gh gives a browser sign-in's keys this start. */
const givenKey = (key: string): GivenKey => ({
  sha256: NodeCrypto.createHash("sha256").update(key).digest("hex"),
  kind: key.startsWith("gho_") ? "account" : "token",
});
const without = (keys: ReadonlyArray<GivenKey>, { sha256 }: GivenKey) =>
  keys.filter((key) => key.sha256 !== sha256);

const gitHubClient = Effect.map(HttpClient.HttpClient, (client) =>
  client.pipe(
    HttpClient.mapRequest(
      HttpClientRequest.setHeaders({
        accept: "application/vnd.github+json",
        "user-agent": "yunoo",
      }),
    ),
  ),
);
/** Asks GitHub to revoke a token, which it takes without saying whether it did, nor when. */
const revoke = Effect.fn("protect.revokeGitHubToken")(
  function* (key: string) {
    const asked = HttpClientRequest.post(`${API}/credentials/revoke`).pipe(
      HttpClientRequest.bodyJsonUnsafe({ credentials: [key] }),
    );
    yield* (yield* gitHubClient).execute(asked);
  },
  Effect.timeout("10 seconds"),
  // Not logged: the key stands in the request.
  Effect.option,
);
/** Whether GitHub refuses `key`, asked from here, `again` times a second apart while it doesn't. */
const isRefused = Effect.fn("protect.isGitHubKeyRefused")(
  function* (key: string, again: number) {
    const used = HttpClientRequest.get(`${API}/user`).pipe(HttpClientRequest.bearerToken(key));
    const { status } = yield* (yield* gitHubClient).execute(used).pipe(
      Effect.repeat({
        until: ({ status }) => status === 401,
        schedule: Schedule.spaced("1 second"),
        times: again,
      }),
    );
    return status === 401;
  },
  Effect.timeout("20 seconds"),
  // Not logged: the key stands in the request.
  Effect.orElseSucceed(() => false),
);

/** Where the owner ends a key GitHub isn't known to refuse. */
const byHand = {
  account: `revoke "GitHub CLI" at ${BOTS_GITHUB_KEY_PAGES.account}, which also signs out every GitHub CLI you use with this account`,
  token: `delete the token at ${BOTS_GITHUB_KEY_PAGES.token}`,
};
/** What signing out says, and the kinds of the keys that may still work. */
interface SignedOut {
  readonly message: string;
  readonly gitHubKeysLeft: ReadonlyArray<GitHubKeyKind>;
}
const nothingLeft = (message: string): SignedOut => ({ message, gitHubKeysLeft: [] });
export const kindsOf = (keys: ReadonlyArray<GivenKey>) => [
  ...new Set(keys.map(({ kind }) => kind)),
];
const mayStillWork = (why: string, kinds: ReadonlyArray<GitHubKeyKind>): SignedOut => ({
  message: `The bots no longer have a GitHub key, but one they were given may still work, for whoever kept a copy: ${why}. To be sure, unless you already did, ${kinds.map((kind) => byHand[kind]).join(", and ")}.`,
  gitHubKeysLeft: kinds,
});

/** What `--off` says when the bots' account did not sign out by itself. */
export const GITHUB_NOT_ASKED: SignedOut = {
  message: `The bots' GitHub key, if they had one, could not be taken back at GitHub, and may still work. Look at ${BOTS_GITHUB_KEY_PAGES.account} and ${BOTS_GITHUB_KEY_PAGES.token}.`,
  gitHubKeysLeft: GitHubKeyKind.literals,
};

const KEY = /^key (\S+)$/;
/**
 * Takes the bots' key back, at GitHub first, then from their home whatever GitHub answers. Gives
 * what to tell the owner; none when the bots' account did not do it, or not to the end.
 */
export const signOutOfGitHub = Effect.fn("protect.signOutOfGitHub")(function* (
  runner: Runner,
  account: string,
  keys: GitHubKeys,
) {
  const said = Option.getOrElse(yield* ask(runner, account, "key"), () => "");
  const given = yield* keys.read;
  if (said === "out") {
    return Option.some(
      given.length === 0
        ? nothingLeft(BOTS_GITHUB_NO_KEY)
        : mayStillWork("it was not in their account, so Yunoo could not end it", kindsOf(given)),
    );
  }
  const key = KEY.exec(said)?.[1];
  if (key === undefined) return Option.none();
  const found = givenKey(key);
  if (found.kind === "token") yield* revoke(key);
  const left = yield* ask(runner, account, found.kind === "token" ? "forget" : "logout");
  if (!Option.contains(left, "out")) return Option.none();
  // Asked from here: what gh says in the bots' account is not proof, nor of this key.
  const isEnded = yield* isRefused(key, 10);
  const others = without(given, found);
  yield* keys.write(isEnded ? others : [...others, found]);
  if (!isEnded) {
    return Option.some(
      mayStillWork("GitHub did not confirm that it stopped working", kindsOf([...others, found])),
    );
  }
  if (others.length > 0) {
    return Option.some(
      mayStillWork("it was not in their account, so Yunoo could not end it", kindsOf(others)),
    );
  }
  return Option.some(
    given.length === 0
      ? mayStillWork("Yunoo has no record of which key that was", GitHubKeyKind.literals)
      : nothingLeft(BOTS_GITHUB_ENDED),
  );
});

/** Why the script stopped before the bots were signed in, by what it said. */
const refusals: Readonly<Record<string, string>> = {
  missing:
    "GitHub CLI is not installed where the bots can run it. Install gh 2.106 or newer for every account of this machine, then try again.",
  old: "This machine's GitHub CLI can't take a key back from the bots. Update gh to 2.106 or newer, then try again.",
  busy: "Another sign-in of the bots to GitHub is going on. Finish it first, or try again in a few minutes.",
  silent: "GitHub did not answer. Check this machine's connection, then try again.",
  refused: "GitHub refused the key it had just given. Try again.",
};

/** Signs the bots in to GitHub and out: `account` fails while protection is off. */
export const makeGitHubAuth = Effect.fn("protect.makeGitHubAuth")(function* (options: {
  readonly account: Effect.Effect<string, ProviderSetupError>;
  readonly runner: Runner;
  readonly keys: GitHubKeys;
  /** A name for the processes of one sign-in, to stop them by. */
  readonly makeRun: () => string;
  readonly onChanged: Effect.Effect<void>;
}) {
  const { account, runner, keys, onChanged } = options;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const http = yield* HttpClient.HttpClient;
  const instanceId = BOTS_GITHUB_SIGN_IN_INSTANCE_ID;
  const failure = (operation: string, detail: string) =>
    new ProviderSetupError({ instanceId, operation, detail });

  /** A key GitHub ended by itself, as it does with an expired one, needs nothing more. */
  const noteEnded = Effect.fnUntraced(function* (user: string) {
    const given = yield* keys.read;
    if (given.length === 0) return;
    const key = KEY.exec(Option.getOrElse(yield* ask(runner, user, "key"), () => ""))?.[1];
    if (key === undefined) return;
    const others = without(given, givenKey(key));
    const isEnded = isRefused(key, 0).pipe(Effect.provideService(HttpClient.HttpClient, http));
    if (others.length < given.length && (yield* isEnded)) yield* keys.write(others);
  });

  const note = (given: GivenKey) =>
    keys.read.pipe(Effect.flatMap((before) => keys.write([...without(before, given), given])));

  const signIn = Effect.fnUntraced(function* (
    how: "web" | "token",
    context: ProviderAuthFlow.ProviderAuthFlowContext,
    token?: string,
  ) {
    const user = yield* account;
    if (onWindows) {
      return yield* failure("start", "The bots can't sign in to GitHub on Windows yet.");
    }
    yield* noteEnded(user);
    const run = options.makeRun();
    const started = asBots(user, BOT_GITHUB_SCRIPT, [how, BOTS_PATH], { run });
    yield* Effect.addFinalizer(() => onChanged);
    // The owner can't end a process of the bots': this runs once the owner's side is gone.
    yield* Effect.addFinalizer(() =>
      runner
        .run({ ...asBots(user, BOT_STOP_SCRIPT, [run, "plain"]), timeout: "20 seconds" })
        .pipe(Effect.ignore),
    );
    const failed = failure("start", "Could not start GitHub CLI as the bots.");
    const child = yield* spawner
      .spawn(
        ChildProcess.make(started.command, started.args, {
          cwd: "/",
          stdin: token === undefined ? "ignore" : Stream.make(new TextEncoder().encode(token)),
          forceKillAfter: "3 seconds",
        }),
      )
      .pipe(Effect.mapError(() => failed));
    let refused = false;
    let said = "";
    yield* Effect.all(
      [
        child.stdout.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.runForEach((line) => {
            const key = /^given (\S*)$/.exec(line)?.[1];
            if (key === undefined) return Effect.sync(() => void (said = line));
            if (token !== undefined) return Effect.void;
            return note(key === "" ? UNSEEN : givenKey(key));
          }),
        ),
        child.stderr.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.runForEach((line) => {
            if (line.includes("HTTP 401")) refused = true;
            const userCode = DEVICE_CODE.exec(line)?.[1];
            return userCode === undefined
              ? Effect.void
              : context.setInteraction({
                  type: "deviceCode",
                  id: "deviceCode",
                  url: DEVICE_PAGE,
                  userCode,
                });
          }),
        ),
      ],
      { concurrency: "unbounded" },
    ).pipe(Effect.mapError(() => failed));
    yield* context.verifying;
    if (SIGNED_IN.test(said)) return;
    const already = /^already (\S+)$/.exec(said)?.[1];
    if (already !== undefined) {
      return yield* failure(
        "start",
        `The bots are already signed in to GitHub as ${already}. Sign them out first: yunoo protect logout github.`,
      );
    }
    const notDone =
      token === undefined
        ? "GitHub did not finish the sign-in. Start again."
        : refused
          ? "GitHub refused this token. Check that it is copied whole and has not expired."
          : "GitHub CLI could not sign in with this token. Try again.";
    return yield* failure("start", refusals[said] ?? notDone);
  });

  const authenticate = Effect.fn("BotGitHub.authenticate")(function* (
    methodId: string,
    context: ProviderAuthFlow.ProviderAuthFlowContext,
  ) {
    if (methodId !== TOKEN_METHOD) return yield* signIn("web", context);
    const submitted = yield* Deferred.make<string>();
    yield* context.setInteraction(
      {
        type: "credentials",
        id: "token",
        fields: [{ name: "token", label: "Fine-grained token", secret: true }],
      },
      (response) => {
        if (response.type !== "credentials") return Effect.void;
        const token = response.values.token?.trim() ?? "";
        return FINE_GRAINED.test(token)
          ? Deferred.succeed(submitted, token).pipe(Effect.asVoid)
          : Effect.fail(
              failure(
                "respond",
                "This is not a fine-grained token: one starts with github_pat_. Other kinds can't be limited to chosen repositories.",
              ),
            );
      },
    );
    const token = yield* Deferred.await(submitted);
    const given = givenKey(token);
    // Before the bots' account has it: whatever happens there, Yunoo knows it was given.
    if (!(yield* note(given))) {
      return yield* failure(
        "start",
        "Yunoo could not save its note of this token, so it did not give it to the bots. Check that its folder can be written and that the disk is not full, then try again.",
      );
    }
    yield* signIn("token", context, token).pipe(
      // A mistyped or expired one casts no doubt; any other may still be used.
      Effect.tapError(() =>
        isRefused(token, 0).pipe(
          Effect.provideService(HttpClient.HttpClient, http),
          Effect.flatMap((isEnded) =>
            isEnded
              ? keys.read.pipe(Effect.flatMap((before) => keys.write(without(before, given))))
              : Effect.void,
          ),
        ),
      ),
    );
  });

  const auth = yield* ProviderAuthFlow.make({
    instanceId,
    credentialBinding: { owner: "provider", key: instanceId },
    methods: Effect.succeed(METHODS),
    defaultMethodId: BROWSER_METHOD,
    authenticate,
    // As long as GitHub's code lasts.
    timeoutMs: Duration.toMillis("15 minutes"),
    logout: account.pipe(
      Effect.flatMap((user) => signOutOfGitHub(runner, user, keys)),
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.ensuring(onChanged),
      Effect.flatMap(
        Option.match({
          onSome: Effect.succeed,
          onNone: () =>
            Effect.fail(
              failure(
                "logout",
                "Could not sign the bots out of GitHub: they may still have access. Try again.",
              ),
            ),
        }),
      ),
    ),
  });
  return {
    ...auth,
    // Said at once, before a page shows anything.
    start: (...args) => account.pipe(Effect.andThen(auth.start(...args))),
    logout: (stopSessions) => account.pipe(Effect.andThen(auth.logout(stopSessions))),
  } satisfies ProviderAuthController;
});
