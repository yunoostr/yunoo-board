/// <reference lib="dom" />
// `test` for web scenarios: e2e's web test plus `yunoo`, which seeds state and opens the signed-in
// app. `yunoo-mobile.ts` is the same for the iOS app.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeWS from "@effect/platform-node/NodeWS";
import { test as base, type Browser, type Cookie } from "@e2e-dev/web";
import {
  CommandId,
  EnvironmentHttpApi,
  ORCHESTRATION_PROTOCOL_VERSION,
  type ProjectMutation,
  ProjectId,
  ProviderInstanceId,
  WsRpcGroup,
} from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import {
  Cookies,
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { Socket } from "effect/socket";

import { APP_DIR, YUNOO_HOME } from "../e2e.config.ts";
import { run, ScenarioError } from "./shell.ts";

export interface YunooState {
  /** Creates a git repository holding `files` and adds it as a project. Returns its path. */
  readonly project: (
    title: string,
    files?: Readonly<Record<string, string | Uint8Array>>,
    /** Its `origin`, set before the server reads the repository, which it does when it adds it. */
    remote?: string,
  ) => Promise<string>;
  /**
   * Starts a thread in a project and plays one replayed turn per message before returning.
   * `model` is a dev replay recording: showcase, todo-list, approval, question, multi-turn,
   * command-output.
   */
  readonly thread: (input: {
    readonly project: string;
    readonly title: string;
    readonly messages: ReadonlyArray<string>;
    readonly model?: string;
  }) => Promise<YunooThread>;
}

export interface YunooThread {
  readonly threadId: string;
}

export interface yunoo extends YunooState {
  /** Registers a project created through the UI for deletion during fixture teardown. */
  readonly trackProject: (id: string) => void;
  /** As `trackProject`, for a project the UI adds without showing its id: named by its folder. */
  readonly trackProjectRoot: (workspaceRoot: string) => void;
  /**
   * Opens the app, signed in, at a path or on a thread `yunoo.thread` returned. Opening the thread
   * by its link is the reliable way to reach it: a sidebar row covers its own title text.
   */
  readonly open: (target?: string | YunooThread) => Promise<void>;
  /**
   * Starts a draft in `project` from the home screen the app shows, as a user does since the home
   * screen opens no draft (YB-218): its prompt opens one in the default project, and the draft's
   * project picker moves it. A string matches the project's title exactly. `prompt` is the home
   * prompt's label in the app's language.
   */
  readonly draft: (project: string | RegExp, prompt?: string) => Promise<void>;
}

/** e2e's fixtures are promise functions; this is the one place an Effect becomes a promise. */
export const runPromise = <A, E>(effect: Effect.Effect<A, E, NodeServices.NodeServices>) =>
  Effect.runPromise(effect.pipe(Effect.provide(NodeServices.layer)));

const decodeLaunched = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ threadId: Schema.String })),
);

const decodeRuntimeState = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ origin: Schema.String, startedAt: Schema.String })),
);

type ServerApi = {
  readonly client: HttpApiClient.ForApi<typeof EnvironmentHttpApi>;
  readonly headers: { readonly authorization: string };
};

/**
 * One API client per running server, signed in once. Each CLI call starts a process that takes
 * about 0.7 s before it does anything, so per-test state goes through the server's HTTP API. A
 * server started again on the same home, as the second server is for each test, gets a new one.
 */
const serverApis = new Map<string, Promise<ServerApi>>();

const uuid = SecureRandom.SecureRandom.pipe(
  Effect.flatMap((random) => random.uuidV4()),
  Effect.provide(NodeCrypto.layer),
);

/** State for the server on `home`, made through the app's own CLI and API: real events, not inserted rows. */
export function makeState(home: string, env: NodeJS.ProcessEnv = {}) {
  const cli = Effect.fn("scenario.cli")(function* (
    args: ReadonlyArray<string>,
    allowExit: ReadonlyArray<number> = [0],
  ) {
    const hostEnvironment = yield* HostProcess.Environment;
    return yield* run(
      yield* HostProcess.ExecutablePath,
      ["apps/server/src/bin.ts", ...args, "--base-dir", home],
      {
        cwd: APP_DIR,
        env: { PATH: hostEnvironment.PATH, HOME: hostEnvironment.HOME, ...env },
        allowExit,
      },
    );
  });

  // The server writes its origin beside its database once it listens. It also prints its pairing
  // token, which can come first, so a missing file is read again.
  const runtimeState = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    return yield* decodeRuntimeState(
      yield* fs.readFileString(path.join(home, "userdata", "server-runtime.json")),
    );
  }).pipe(
    Effect.retry({
      schedule: Schedule.spaced("50 millis"),
      times: 100,
      while: (error) => error._tag === "PlatformError" && error.reason._tag === "NotFound",
    }),
  );
  const connect = Effect.fn("scenario.connect")(function* (origin: string) {
    const issued = yield* cli(["auth", "session", "issue", "--token-only", "--label", "scenario"]);
    const client = yield* HttpApiClient.make(EnvironmentHttpApi, { baseUrl: origin });
    return { client, headers: { authorization: `Bearer ${issued.stdout.trim()}` } };
  }, Effect.provide(FetchHttpClient.layer));
  const api = Effect.gen(function* () {
    const { origin, startedAt } = yield* runtimeState;
    const key = `${home}\n${origin}\n${startedAt}`;
    return yield* Effect.tryPromise({
      try: () => {
        const known = serverApis.get(key);
        if (known !== undefined) return known;
        const connecting = runPromise(connect(origin));
        serverApis.set(key, connecting);
        // A failed sign-in is not kept: the next test tries again.
        connecting.catch(() => serverApis.delete(key));
        return connecting;
      },
      catch: (cause) => new ScenarioError({ message: `Could not reach the server API: ${cause}` }),
    });
  });
  const mutate = Effect.fn("scenario.mutate")(function* (mutation: ProjectMutation) {
    const { client, headers } = yield* api;
    return yield* client.projects
      .mutate({ headers, payload: mutation })
      .pipe(
        Effect.mapError((cause) => new ScenarioError({ message: `${mutation.type}: ${cause}` })),
      );
  });
  const projects: Array<ProjectId> = [];
  const projectRoots: Array<string> = [];

  const project = Effect.fn("scenario.project")(function* (
    title: string,
    files: Readonly<Record<string, string | Uint8Array>>,
    remote?: string,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    // Its own folder per test: the server and this home outlive one test.
    yield* fs.makeDirectory(path.join(home, "workspaces"), { recursive: true });
    const parent = yield* fs.makeTempDirectory({
      directory: path.join(home, "workspaces"),
      prefix: "w-",
    });
    const workspace = path.join(parent, title);
    for (const [file, content] of Object.entries({ "README.md": "", ...files })) {
      yield* fs.makeDirectory(path.dirname(path.join(workspace, file)), { recursive: true });
      yield* typeof content === "string"
        ? fs.writeFileString(path.join(workspace, file), content)
        : fs.writeFile(path.join(workspace, file), content);
    }
    const git = (args: ReadonlyArray<string>) => run("git", args, { cwd: workspace });
    const author = ["-c", "user.name=Scenario", "-c", "user.email=scenario@example.invalid"];
    yield* git(["init", "--quiet", "--initial-branch=main"]);
    yield* git(["add", "--all"]);
    yield* git([...author, "commit", "--quiet", "--message", "Initial commit"]);
    if (remote !== undefined) yield* git(["remote", "add", "origin", remote]);
    const created = yield* mutate({
      type: "project.create",
      commandId: CommandId.make(yield* uuid),
      projectId: ProjectId.make(yield* uuid),
      title,
      workspaceRoot: workspace,
    });
    projects.push(created.id);
    return workspace;
  });

  const thread = Effect.fn("scenario.thread")(function* (input: {
    readonly project: string;
    readonly title: string;
    readonly messages: ReadonlyArray<string>;
    readonly model?: string;
  }) {
    // Exit code 2 means the turn waits for an answer, which a scenario may want to start from.
    const turn = (args: ReadonlyArray<string>) =>
      cli(["thread", ...args, "--wait", "--json"], [0, 2]);
    const [first = "Start", ...rest] = input.messages;
    const replay = ["--provider", "devReplay", "--model", input.model ?? "multi-turn"];
    // Until its first ACP probe finishes, the replay provider advertises only a placeholder model.
    const started = yield* turn([
      "start",
      input.project,
      first,
      "--title",
      input.title,
      ...replay,
    ]).pipe(
      Effect.retry({
        schedule: Schedule.spaced("250 millis"),
        times: 40,
        while: (error) => error.message.includes("is not advertised by provider devReplay"),
      }),
    );
    const { threadId } = yield* decodeLaunched(started.stdout);
    for (const message of rest) yield* turn(["send", threadId, message]);
    return { threadId } satisfies YunooThread;
  });

  return {
    cli,
    trackProject: (id: string) => {
      projects.push(ProjectId.make(id));
    },
    trackProjectRoot: (workspaceRoot: string) => {
      projectRoots.push(workspaceRoot);
    },
    state: {
      project: (title, files = {}, remote?: string) => runPromise(project(title, files, remote)),
      thread: (input) => runPromise(thread(input)),
    } satisfies YunooState,
    // The server outlives the test, so the next one must not see this one's projects.
    cleanup: Effect.forEach(
      projects,
      (projectId) =>
        Effect.flatMap(uuid, (commandId) =>
          mutate({
            type: "project.delete",
            commandId: CommandId.make(commandId),
            projectId,
            force: true,
          }),
        ),
      { discard: true },
    ).pipe(
      Effect.andThen(
        // Exit 1: the test failed before it added the project.
        Effect.forEach(
          projectRoots,
          (root) => cli(["project", "remove", root, "--force"], [0, 1]),
          { discard: true },
        ),
      ),
    ),
  };
}

const sameSite = { lax: "Lax", strict: "Strict", none: "None" } as const;

/**
 * Signs in the way the pairing page does and returns the session cookies. Opening the page
 * instead races its reload after sign-in against the test's next `app.open`.
 */
const signIn = Effect.fn("scenario.signIn")(function* (baseUrl: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const credential = yield* fs.readFileString(path.join(YUNOO_HOME, "browser-dev-token"));
  const client = yield* HttpApiClient.make(EnvironmentHttpApi, { baseUrl });
  // Only the cookies are read: a proof runs this against a base server whose body may differ.
  const response = yield* client.auth
    .browserSession({ payload: { credential }, responseMode: "response-only" })
    .pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.retry({
        schedule: Schedule.spaced("500 millis"),
        while: (error) => {
          if (!HttpClientError.isHttpClientError(error)) return false;
          const status = error.response?.status;
          return (
            error.reason._tag === "TransportError" ||
            status === 502 ||
            status === 503 ||
            status === 504
          );
        },
      }),
      Effect.timeout("15 seconds"),
    );
  // Drops the expired cookies that only clear an older session.
  const cookies = Cookies.mergeIntoArray(
    [],
    baseUrl,
    response.cookies,
    yield* Clock.currentTimeMillis,
  );
  return cookies.map(({ name, value, options = {} }): Cookie => ({
    name,
    value,
    // The server sets no Domain and `Path=/`, which is what a cookie for the origin gets.
    url: baseUrl,
    ...(options.expires && { expires: Math.floor(options.expires.getTime() / 1000) }),
    ...(options.httpOnly !== undefined && { httpOnly: options.httpOnly }),
    ...(options.secure !== undefined && { secure: options.secure }),
    ...(options.sameSite && { sameSite: sameSite[options.sameSite] }),
  }));
}, Effect.provide(FetchHttpClient.layer));

/** The id every thread link starts with, asked of the server the app talks to. */
export const environmentId = (baseUrl: string) =>
  HttpClient.get(`${baseUrl}/.well-known/yunoo/environment`).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(
      HttpClientResponse.schemaBodyJson(Schema.Struct({ environmentId: Schema.String })),
    ),
    Effect.map((environment) => environment.environmentId),
    Effect.provide(FetchHttpClient.layer),
  );

/** The typed RPC client of the server on `home` at `origin`, signed in through its own CLI. */
export const rpcClient = Effect.fn("scenario.rpcClient")(function* (home: string, origin: string) {
  const issued = yield* makeState(home).cli(["auth", "session", "issue", "--token-only"]);
  const { ticket } = yield* HttpClient.execute(
    HttpClientRequest.post(`${origin}/api/auth/websocket-ticket`).pipe(
      HttpClientRequest.bearerToken(issued.stdout.trim()),
    ),
  ).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(Schema.Struct({ ticket: Schema.String }))),
    Effect.provide(FetchHttpClient.layer),
  );
  // Built into the caller's scope: `Effect.provide` would close the socket once `make` returns.
  const protocol = yield* Layer.build(
    RpcClient.layerProtocolSocket().pipe(
      Layer.provide(
        Socket.layerWebSocket(
          `${origin.replace(/^http/, "ws")}/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION}&wsTicket=${encodeURIComponent(ticket)}`,
        ),
      ),
      Layer.provide(RpcSerialization.layerJson),
      Layer.provide(NodeWS.layerWebSocketConstructor),
    ),
  );
  return yield* RpcClient.make(WsRpcGroup).pipe(Effect.provideContext(protocol));
});

/**
 * Lets the files of the workflows folder run, as a person who read them does, or stops them.
 * Answers whether they could run before.
 */
export const setWorkflows = Effect.fn("scenario.setWorkflows")(function* (
  origin: string,
  isAllowed: boolean,
) {
  const client = yield* rpcClient(YUNOO_HOME, origin);
  const review = yield* client["workflows.reviewFiles"]({});
  if (isAllowed && !review.isAllowed) {
    const answer = yield* client["workflows.allowFiles"]({ digest: review.digest ?? "" });
    if (!answer.isAllowed) return yield* Effect.die("The workflow files changed as they were read");
  }
  if (!isAllowed) yield* client["workflows.stopFiles"]({});
  return review.isAllowed;
}, Effect.scoped);

const decodeProviderInstances = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      providerInstances: Schema.optional(Schema.Record(Schema.String, Schema.Struct({}))),
    }),
  ),
);

/** The provider instances the server's settings file names, or null when it cannot be read. */
const providerInstanceIds = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const settings = yield* decodeProviderInstances(
    yield* fs.readFileString(path.join(YUNOO_HOME, "userdata/settings.json")),
  );
  return Object.keys(settings.providerInstances ?? {});
}).pipe(Effect.orElseSucceed(() => null));

/**
 * Removes the provider instances a test added. Left behind, a replay agent's models show twice in
 * every later model picker.
 */
const removeAddedProviders = Effect.fn("scenario.removeAddedProviders")(function* (
  before: ReadonlyArray<string> | null,
  origin: string,
) {
  const now = yield* providerInstanceIds;
  if (before === null || now === null) return;
  const added = now.filter((id) => !before.includes(id));
  if (added.length === 0) return;
  const client = yield* rpcClient(YUNOO_HOME, origin);
  for (const id of added) {
    yield* client["server.updateSettings"]({
      patch: {},
      providerInstanceMutation: { operation: "remove", instanceId: ProviderInstanceId.make(id) },
    });
  }
}, Effect.scoped);

export const test = base.extend<{ yunoo: yunoo }>({
  yunoo: async ({ app, browser, screen }, use) => {
    const { state, cleanup, trackProject, trackProjectRoot } = makeState(YUNOO_HOME);
    const providersBefore = await runPromise(providerInstanceIds);
    await use({
      ...state,
      trackProject,
      trackProjectRoot,
      open: async (target = "/") => {
        const baseUrl = app.baseUrl ?? "";
        await browser.setCookies(await runPromise(signIn(baseUrl)));
        await app.open(
          typeof target === "string"
            ? target
            : `/${await runPromise(environmentId(baseUrl))}/${target.threadId}`,
        );
      },
      draft: async (project, prompt = "Ask your team something…") => {
        await screen.getByRole("button", prompt).tap();
        // The draft's project picker has no accessible name of its own.
        const picker = browser.locator("[data-draft-project-trigger]");
        await picker.waitFor();
        // The picker can still change just after it appears, while the draft settles on its
        // default project: read it once two reads agree.
        // ponytail: 300 ms between reads; wait on the draft's project instead if that proves short.
        const read = async () => (await picker.textContent())?.trim() ?? "";
        let previous: string | undefined;
        let current = await read();
        while (current !== previous) {
          previous = current;
          await runPromise(Effect.sleep("300 millis"));
          current = await read();
        }
        if (typeof project === "string" ? current !== project : !project.test(current)) {
          await picker.tap();
          await screen.getByRole("option", project, { exact: true }).tap();
        }
        await picker.filter({ hasText: project }).waitFor();
      },
    });
    await runPromise(cleanup);
    await runPromise(removeAddedProviders(providersBefore, app.baseUrl ?? ""));
  },
});

/** Test option for a web scenario: the iOS target skips it. */
export const WEB = { platforms: ["web"] } as const;

/**
 * Selects everything in the focused terminal. The app reads `navigator.platform`: Meta+A on macOS,
 * Ctrl+Shift+A elsewhere.
 */
export const selectAllInTerminal = async (browser: Browser) =>
  browser.keyboard.press(
    (await browser.evaluate(() => navigator.platform.startsWith("Mac")))
      ? "Meta+a"
      : "Control+Shift+A",
  );

/** The platform of the host the server runs on: scenarios run on the same machine. */
export const HOST_PLATFORM = HostProcess.Platform.defaultValue();

/**
 * Why a scenario that puts a fake `git` in the yunoo home's `bin` skips on macOS: the server takes
 * its login shell's PATH first, and macOS `path_helper` puts `/usr/bin`, with Apple's git, ahead.
 */
export const FAKE_GIT_SKIPS_MACOS =
  "The server's login-shell PATH puts /usr/bin/git ahead of the scenario's fake git on macOS.";
