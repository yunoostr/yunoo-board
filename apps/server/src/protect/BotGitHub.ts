/**
 * The bots' own sign-in to GitHub, one for all of them. The key is in one place, gh's in the bots'
 * home, where git and gh ask for it each time they need it: taking it back reaches threads already
 * open. gh takes back the keys it asked for itself; a pasted one passes through this process, on its
 * way to GitHub, to be revoked.
 */
import {
  type BotsSignIn,
  BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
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
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import type * as ProcessRunner from "../processRunner.ts";
import { BOT_GITHUB_SCRIPT, BOT_STOP_SCRIPT } from "./scripts.ts";
import { asBots } from "./system.ts";

const PATH = "/usr/local/bin:/usr/bin:/bin";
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
const ask = (runner: Runner, account: string, action: "state" | "logout" | "forget") =>
  runner.run({ ...asBots(account, BOT_GITHUB_SCRIPT, [action, PATH]), timeout: "2 minutes" }).pipe(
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
    changed: Effect.sync(() => {
      known = undefined;
    }),
  };
});

/** Asks GitHub to revoke `key`, then whether it still takes it: true only once it refuses it. */
const revoke = Effect.fn("protect.revokeGitHubToken")(
  function* (key: string) {
    const client = (yield* HttpClient.HttpClient).pipe(
      HttpClient.mapRequest(
        HttpClientRequest.setHeaders({
          accept: "application/vnd.github+json",
          "user-agent": "yunoo",
        }),
      ),
    );
    const asked = HttpClientRequest.post(`${API}/credentials/revoke`).pipe(
      HttpClientRequest.bodyJsonUnsafe({ credentials: [key] }),
    );
    const used = HttpClientRequest.get(`${API}/user`).pipe(HttpClientRequest.bearerToken(key));
    yield* client.execute(asked);
    // GitHub takes the request without saying whether it did it, nor when.
    const { status } = yield* client.execute(used).pipe(
      Effect.repeat({
        until: ({ status }) => status === 401,
        schedule: Schedule.spaced("1 second"),
        times: 10,
      }),
    );
    return status === 401;
  },
  Effect.timeout("25 seconds"),
  // Not logged: the key stands in the request.
  Effect.orElseSucceed(() => false),
);

const NOT_CONFIRMED =
  "The bots no longer have their GitHub key, but GitHub did not confirm that it stopped working: whoever kept a copy could still use it.";
/** Where the owner ends a key GitHub did not say it revoked. */
const byHand = {
  account: `${NOT_CONFIRMED} To be sure, revoke "GitHub CLI" at https://github.com/settings/applications: that also signs out every GitHub CLI you use with this account.`,
  token: `${NOT_CONFIRMED} To be sure, delete the token at https://github.com/settings/personal-access-tokens.`,
};

/** What `--off` says when the bots' account did not sign out by itself. */
export const GITHUB_NOT_ASKED =
  "The bots' GitHub key, if they had one, could not be taken back at GitHub, and may still work. Look at https://github.com/settings/applications and https://github.com/settings/personal-access-tokens.";

/**
 * Takes the bots' key back, at GitHub first, then from their home whatever GitHub answers. Gives
 * what to tell the owner; none when the bots' account did not do it, or not to the end.
 */
export const signOutOfGitHub = Effect.fn("protect.signOutOfGitHub")(function* (
  runner: Runner,
  account: string,
) {
  const said = Option.getOrElse(yield* ask(runner, account, "logout"), () => "");
  if (said === "out") return Option.some("The bots were not signed in to GitHub.");
  const revoked = "The bots are signed out of GitHub, and GitHub no longer takes their key.";
  if (said === "revoked") return Option.some(revoked);
  if (said === "unconfirmed") return Option.some(byHand.account);
  const key = /^key (\S+)$/.exec(said)?.[1];
  if (key === undefined) return Option.none();
  const isRevoked = yield* revoke(key);
  const forgotten = yield* ask(runner, account, "forget");
  if (!Option.contains(forgotten, "out")) return Option.none();
  return Option.some(isRevoked ? revoked : byHand.token);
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
  /** A name for the processes of one sign-in, to stop them by. */
  readonly makeRun: () => string;
  readonly onChanged: Effect.Effect<void>;
}) {
  const { account, runner, onChanged } = options;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const http = yield* HttpClient.HttpClient;
  const instanceId = BOTS_GITHUB_SIGN_IN_INSTANCE_ID;
  const failure = (operation: string, detail: string) =>
    new ProviderSetupError({ instanceId, operation, detail });

  const signIn = Effect.fnUntraced(function* (
    how: "web" | "token",
    context: ProviderAuthFlow.ProviderAuthFlowContext,
    token?: string,
  ) {
    const user = yield* account;
    const run = options.makeRun();
    const started = asBots(user, BOT_GITHUB_SCRIPT, [how, PATH], { run });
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
    const [last] = yield* Effect.all(
      [
        child.stdout.pipe(Stream.decodeText(), Stream.splitLines, Stream.runLast),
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
    const said = Option.getOrElse(last, () => "");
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
    yield* signIn("token", context, yield* Deferred.await(submitted));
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
      Effect.flatMap((user) => signOutOfGitHub(runner, user)),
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
