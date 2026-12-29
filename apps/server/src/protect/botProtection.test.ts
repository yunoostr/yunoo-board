import { assert, it } from "@effect/vitest";
import {
  type Bot,
  BotId,
  BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
  BOTS_SIGN_IN_INSTANCE_IDS,
  type BotProtectionSetup,
  type BotsSignIn,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@yunoo/contracts";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as Bots from "../bots/Bots.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BotAccountTestkit from "./BotAccount.testkit.ts";
import { botProtection } from "./botProtection.ts";
import * as ProtectionSetupTestkit from "./ProtectionSetup.testkit.ts";

const bot = (id: string, instanceId: string): Bot => ({
  id: BotId.make(id),
  name: id,
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "beret" },
  projects: [],
  model: { instanceId: ProviderInstanceId.make(instanceId), model: "some-model" },
  effort: null,
  permissions: "auto-accept-edits",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-29T00:00:00.000Z",
  updatedAt: "2026-12-29T00:00:00.000Z",
});

it.effect("gives a screen the bots' sign-ins and who can't start, now and as they change", () =>
  Effect.gen(function* () {
    const changes = yield* PubSub.unbounded<void>();
    let isOn = true;
    let claude: BotsSignIn = "notConnected";
    let known: BotsSignIn | undefined;
    const setupChanges = yield* PubSub.unbounded<void>();
    let setup: BotProtectionSetup = ProtectionSetupTestkit.SETUP;
    const layer = Layer.mergeAll(
      BotAccountTestkit.layerTest({
        bound: () => false,
        runsAsOwner: () => false,
        release: () => {},
        launch: () => undefined,
        isOn: Effect.sync(() => isOn),
        signIns: Effect.succeed({
          ...BotAccountTestkit.signedIn,
          state: (agent) =>
            Effect.sync(() => (agent === "claude" ? (known = claude) : "connected")),
          last: (agent) => Effect.sync(() => (agent === "claude" ? known : "connected")),
          subscribe: PubSub.subscribe(changes),
        }),
      }),
      Layer.mock(Bots.Bots)({
        list: Effect.succeed({
          bots: [bot("on-claude", "claudeAgent"), bot("on-key", "work"), bot("on-set", "set")],
          broken: [{ id: "unreadable" }],
        }),
      }),
      ProtectionSetupTestkit.layerTest({
        setup: Effect.sync(() => setup),
        subscribe: PubSub.subscribe(setupChanges),
      }),
      Layer.succeed(ServerConfig.ServerConfig, { stateDir: "/state" } as never),
      ServerSettings.layerTest({
        providerInstances: {
          [ProviderInstanceId.make("work")]: {
            driver: ProviderDriverKind.make("claudeAgent"),
            environment: [{ name: "ANTHROPIC_API_KEY", value: "FAKE-KEY", sensitive: true }],
          },
          [ProviderInstanceId.make("set")]: {
            driver: ProviderDriverKind.make("codex"),
            config: { launchArgs: "FAKE-KEY" },
          },
        },
      }),
      FileSystem.layerNoop({
        readLink: () => Effect.succeed("1.0.0"),
        exists: () => Effect.succeed(true),
        readFileString: () =>
          Effect.succeed(
            '{"account":"yunoo-bots","owner":"me","systemd":true,"since":"2026-12-29T00:00:00.000Z"}',
          ),
      }),
      Path.layer,
      // Without its tables: the old tasks can't be read.
      NodeSqliteClient.layer({ filename: ":memory:" }),
    );
    yield* Effect.gen(function* () {
      const states = yield* Stream.toQueue(botProtection, { capacity: "unbounded" });
      // At once, before an agent answered whether it is signed in.
      const early = yield* Queue.take(states);
      assert.deepStrictEqual(
        early.agents.map(({ signIn }) => signIn),
        ["checking", "connected"],
      );
      const first = yield* Queue.take(states);
      assert.deepStrictEqual(first, {
        isOn: true,
        since: "2026-12-29T00:00:00.000Z",
        setup: ProtectionSetupTestkit.SETUP,
        agents: [
          {
            agent: "claude",
            signInInstanceId: BOTS_SIGN_IN_INSTANCE_IDS.claude,
            version: "1.0.0",
            signIn: "notConnected",
            bots: [{ id: BotId.make("on-claude"), name: "on-claude" }],
          },
          {
            agent: "codex",
            signInInstanceId: BOTS_SIGN_IN_INSTANCE_IDS.codex,
            version: "1.0.0",
            signIn: "connected",
            bots: [{ id: BotId.make("on-set"), name: "on-set" }],
          },
        ],
        gitHub: {
          signInInstanceId: BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
          signIn: "connected",
          login: "bots",
        },
        blocked: [
          {
            id: BotId.make("on-key"),
            name: "on-key",
            reason: "signIn",
            detail: "ANTHROPIC_API_KEY",
          },
        ],
        leftOut: [{ id: BotId.make("on-set"), name: "on-set", settings: ["launchArgs"] }],
        unread: ["unreadable"],
      });
      assert.notInclude(JSON.stringify(first), "FAKE-KEY");

      claude = "connected";
      yield* PubSub.publish(changes, undefined);
      assert.equal((yield* Queue.take(states)).agents[0]?.signIn, "connected");

      // Turned off by the command, apart from the server; what didn't change isn't sent again.
      yield* TestClock.adjust("1 minute");
      assert.equal(yield* Queue.size(states), 0);
      isOn = false;
      yield* TestClock.adjust("15 seconds");
      const off = yield* Queue.take(states);
      assert.isFalse(off.isOn);
      assert.isNull(off.since);
      assert.notProperty(off, "unsignedTasks");
      assert.deepStrictEqual(
        off.agents.map(({ signIn }) => signIn),
        ["unknown", "unknown"],
      );
      assert.deepInclude(off.gitHub, { signIn: "unknown", login: null });

      setup = { ...setup, turnOn: "window", step: "password" };
      yield* PubSub.publish(setupChanges, undefined);
      assert.equal((yield* Queue.take(states)).setup.step, "password");
    }).pipe(Effect.scoped, Effect.provide(layer));
  }),
);
