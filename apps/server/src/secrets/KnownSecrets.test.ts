import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AUTOMATION_LIMITS, AutomationGraph, type AutomationValue } from "@yunoo/contracts";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as LogMask from "../observability/LogMask.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import { WITHHELD } from "../scheduledTasks/webhookUrlToken.ts";
import * as KnownSecrets from "./KnownSecrets.ts";

const isGraph = Schema.is(AutomationGraph);

it("withholds a secret from the names of the fields a workflow could not take", () => {
  const mask = KnownSecrets.maskOf({
    text: (text) => text.replaceAll("hunter22", "•••"),
    cut: (text, at) => Math.min(text.length, at),
  });
  assert.deepStrictEqual(
    KnownSecrets.maskedFailure(mask, {
      code: "badPayload",
      misfit: { missing: ["hunter22"], wrong: ["a.hunter22"], takes: ["title"] },
    }),
    { code: "badPayload", misfit: { missing: ["•••"], wrong: ["a.•••"], takes: ["title"] } },
  );
});

/** A server whose secrets folder is `write`'s to fill. */
const withSecrets = <A, E>(
  use: (
    write: (name: string, value: string | Uint8Array) => Effect.Effect<void>,
  ) => Effect.Effect<
    A,
    E,
    | KnownSecrets.KnownSecrets
    | SqlClient.SqlClient
    | LogMask.LogMask
    | ServerSecretStore.ServerSecretStore
    | FileSystem.FileSystem
  >,
  /** Runs each time the folder was listed, before what it names is read. */
  onListed: Effect.Effect<void> = Effect.void,
) =>
  Effect.gen(function* () {
    const files = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* files.makeTempDirectoryScoped({ prefix: "yunoo-secrets-" });
    let written = 0;
    const write = (name: string, value: string | Uint8Array) =>
      Effect.gen(function* () {
        const place = path.join(directory, `${name}.bin`);
        yield* typeof value === "string"
          ? files.writeFileString(place, value)
          : files.writeFile(place, value);
        // Two writes in one tick of the disk's clock still are two changes of the folder.
        written += 1;
        yield* files.utimes(directory, written, written);
      }).pipe(Effect.orDie);
    const layer = KnownSecrets.layer.pipe(
      Layer.provideMerge(Layer.mock(ServerSecretStore.ServerSecretStore)({ directory })),
      Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
      Layer.provideMerge(LogMask.layer),
      Layer.provide(
        Layer.succeed(FileSystem.FileSystem, {
          ...files,
          readDirectory: (...asked) => Effect.tap(files.readDirectory(...asked), () => onListed),
        }),
      ),
    );
    return yield* Effect.andThen(runMigrations(), use(write)).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const masked = (text: string) =>
  Effect.flatMap(KnownSecrets.KnownSecrets, ({ mask }) => Effect.map(mask, (on) => on.text(text)));

it.effect("a secret is withheld from the moment it is stored, and so is a part of a long one", () =>
  withSecrets(
    Effect.fnUntraced(function* (write) {
      const long = `${"abcdefgh".repeat(8)}${"ijklmnop".repeat(8)}`;
      assert.strictEqual(yield* masked("clé tok-123456789 ici"), "clé tok-123456789 ici");
      yield* write("first", "tok-123456789");
      assert.strictEqual(yield* masked("clé tok-123456789 ici"), `clé ${WITHHELD} ici`);
      yield* write("second", long);
      assert.strictEqual(yield* masked(`${long.slice(0, 64)}!`), `${WITHHELD}!`);
      assert.strictEqual(yield* masked("clé tok-123456789 ici"), `clé ${WITHHELD} ici`);
    }),
  ),
);

it.effect("of a stored credential only the fields that hold a secret are withheld", () =>
  withSecrets(
    Effect.fnUntraced(function* (write) {
      yield* write(
        "account",
        JSON.stringify({
          host: "linear.example.com",
          accessToken: "tok-987654321",
          login: "atelier-du-nord",
        }),
      );
      assert.strictEqual(
        yield* masked("atelier-du-nord sur linear.example.com avec tok-987654321"),
        `atelier-du-nord sur linear.example.com avec ${WITHHELD}`,
      );
    }),
  ),
);

it.effect("a secret kept with its scheme is withheld without it", () =>
  withSecrets(
    Effect.fnUntraced(function* (write) {
      yield* write("bearer", "Bearer tok-bearer-1234");
      yield* write("token", "token tok-github-5678");
      yield* write("basic", `Basic ${btoa("atelier:mot-de-passe-9")}`);
      yield* write(
        "header",
        JSON.stringify({ headers: { authorization: "Bearer tok-json-4321" } }),
      );
      for (const secret of [
        "tok-bearer-1234",
        "tok-github-5678",
        btoa("atelier:mot-de-passe-9"),
        "mot-de-passe-9",
        "tok-json-4321",
      ]) {
        assert.strictEqual(yield* masked(`voici ${secret}.`), `voici ${WITHHELD}.`);
      }
      assert.strictEqual(yield* masked("Bearer tok-bearer-1234"), `Bearer ${WITHHELD}`);
    }),
  ),
);

it.effect(
  "a secret in a JSON value is withheld however deep it is, and what is not one stays",
  () =>
    withSecrets(
      Effect.fnUntraced(function* (write) {
        yield* write("scalar", JSON.stringify("tok-scalar-1234"));
        yield* write(
          "nested",
          JSON.stringify({
            data: { value: "tok-nested-1234", environment: "production", owner: "atelier-du-nord" },
            credential: { value: "phrasesecrete", host: "linear.example.com" },
            document: JSON.stringify({ list: [{ value: "tok-inner-1234" }] }),
            site: "https://atelier.example.com",
            contact: "equipe@example.com",
            since: "2026-12-24T09:00:00.000Z",
          }),
        );
        for (const secret of [
          "tok-scalar-1234",
          "tok-nested-1234",
          "phrasesecrete",
          "tok-inner-1234",
        ]) {
          assert.strictEqual(yield* masked(`voici ${secret}.`), `voici ${WITHHELD}.`);
        }
        const plain =
          "production atelier-du-nord linear.example.com https://atelier.example.com " +
          "equipe@example.com 2026-12-24T09:00:00.000Z";
        assert.strictEqual(yield* masked(plain), plain);
      }),
    ),
);

it.effect("a short value and a signing key made of raw bytes change no text", () =>
  withSecrets(
    Effect.fnUntraced(function* (write) {
      yield* write("short", "oui");
      yield* write("raw", Uint8Array.from([0, 1, 2, 3, 200, 201, 202, 203, 204]));
      assert.strictEqual(yield* masked("oui, c'est ça"), "oui, c'est ça");
    }),
  ),
);

it.effect(
  "the addresses that start runs and their signing keys are secrets too, in any field",
  () =>
    withSecrets(
      Effect.fnUntraced(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`PRAGMA foreign_keys = OFF`;
        yield* sql`
        INSERT INTO automation_hooks (automation_id, hook_id, token, signing_key)
        VALUES ('a', 'h', 'hook-token-123456', 'whsec-abcdef123')
      `;
        yield* sql`INSERT INTO workflow_hooks (hook_id, token) VALUES ('w', 'workflow-token-1')`;
        assert.strictEqual(yield* masked("workflow-token-1"), WITHHELD);
        const { mask } = yield* KnownSecrets.KnownSecrets;
        const on = yield* mask;
        const value: Schema.Json = { a: ["x hook-token-123456"], "whsec-abcdef123": 3 };
        assert.deepStrictEqual(on.json(value), { a: [`x ${WITHHELD}`], [WITHHELD]: 3 });
        assert.deepStrictEqual(
          KnownSecrets.maskedAbout(on, {
            code: "tooManyStartsHere",
            busiest: [{ name: "Sort hook-token-123456", count: 3 }],
          }).busiest,
          [{ name: `Sort ${WITHHELD}`, count: 3 }],
        );
        const source = { name: "hook-token-123456", scope: "acme/hook-token-123456" };
        const hidden = { name: WITHHELD, scope: `acme/${WITHHELD}` };
        assert.deepStrictEqual(
          KnownSecrets.maskedAbout(on, {
            code: "partlyFound",
            ...source,
            sources: [source, { name: "linear" }],
            others: [source],
          }),
          {
            code: "partlyFound",
            ...hidden,
            sources: [hidden, { name: "linear" }],
            others: [hidden],
          },
        );
      }),
    ),
);

it.effect("a graph shown keeps the names that hold it together, whatever is withheld", () =>
  withSecrets(
    Effect.fnUntraced(function* (write) {
      yield* write("key", "tell-everyone");
      const { mask } = yield* KnownSecrets.KnownSecrets;
      const graph = (said: string): AutomationGraph => ({
        trigger: { type: "issueOpened", project: "project-1" },
        steps: [
          {
            id: "tell-everyone",
            title: said,
            type: "notify",
            message: [
              { text: said },
              { ref: { step: "tell-everyone", path: ["title"] } },
            ] as AutomationValue,
          },
        ],
        links: [{ from: "trigger", to: "tell-everyone" }],
      });
      const shown = KnownSecrets.maskedGraph(yield* mask, graph("tell-everyone"));
      assert.deepStrictEqual(shown, graph(WITHHELD));
    }),
  ),
);

it.effect("a graph shown loses none of its text to a secret shorter than its mark", () =>
  withSecrets(
    Effect.fnUntraced(function* (write) {
      yield* write("key", "hunter22");
      const { mask } = yield* KnownSecrets.KnownSecrets;
      const on = yield* mask;
      const graph = (title: string): AutomationGraph => ({
        trigger: { type: "manual" },
        steps: [{ id: "tell", title, type: "notify", message: [{ text: "Bonjour" }] }],
        links: [{ from: "trigger", to: "tell" }],
      });
      const said = "hunter22, then hunter22 for Paul";
      const shown = KnownSecrets.maskedGraph(on, graph(said));
      assert.deepStrictEqual(shown, graph(`${WITHHELD}, then ${WITHHELD} for Paul`));

      // No room left: the text ends early, and the graph can still be sent.
      const full = `hunter22${"a".repeat(AUTOMATION_LIMITS.title - 8)}`;
      const cut = KnownSecrets.maskedGraph(on, graph(full));
      assert.strictEqual(cut.steps[0]?.title, `${WITHHELD}${full.slice(8, -2)}`);

      // The mark is never cut, wherever it stands: a part of it would say nothing of a secret.
      const last = `${"a".repeat(AUTOMATION_LIMITS.title - 8)}hunter22`;
      const kept = KnownSecrets.maskedGraph(on, graph(last));
      assert.strictEqual(kept.steps[0]?.title, `${last.slice(0, -10)}${WITHHELD}`);
      const many = KnownSecrets.maskedGraph(on, graph("hunter22".repeat(25)));
      assert.strictEqual(many.steps[0]?.title, WITHHELD.repeat(20));
    }),
  ),
);

it.effect("a text too long for its field costs the others nothing, and shows no secret", () =>
  withSecrets(
    Effect.fnUntraced(function* (write) {
      yield* write("key", "hunter22");
      const { mask } = yield* KnownSecrets.KnownSecrets;
      const on = yield* mask;
      const graph = (...titles: ReadonlyArray<string>): AutomationGraph => ({
        trigger: { type: "manual" },
        steps: titles.map((title, index) => ({
          id: `tell-${index}`,
          title,
          type: "notify",
          message: [{ text: `${title} to Paul` }],
        })),
        links: [{ from: "trigger", to: "tell-0" }],
      });
      const said = "hunter22, then hunter22 for Paul";
      const full = `hunter22${"a".repeat(AUTOMATION_LIMITS.title - 8)}`;
      const held = graph(said, full, said, full);
      const shown = KnownSecrets.maskedGraph(on, held);
      const whole = `${WITHHELD}, then ${WITHHELD} for Paul`;
      assert.deepStrictEqual(
        shown.steps.map((step) => step.title),
        [whole, `${WITHHELD}${full.slice(8, -2)}`, whole, `${WITHHELD}${full.slice(8, -2)}`],
      );
      // The message of the step has more room than its title.
      assert.deepStrictEqual(
        shown.steps.map((step) => (step.type === "notify" ? step.message : null)),
        [whole, `${WITHHELD}${full.slice(8)}`, whole, `${WITHHELD}${full.slice(8)}`].map((text) => [
          { text: `${text} to Paul` },
        ]),
      );
      assert.notInclude(JSON.stringify(shown), "hunter");
      assert.isTrue(isGraph(shown));
    }),
  ),
);

/** A scheduled task `id` whose address and signing key are these. */
const scheduled = (id: string, token: string, secret: string | null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const columns = yield* sql<{ readonly name: string; readonly type: string }>`
      SELECT name, type FROM pragma_table_info('scheduled_tasks')
      WHERE "notnull" = 1 AND dflt_value IS NULL AND name <> 'task_id'
    `;
    yield* sql`INSERT INTO scheduled_tasks ${sql.insert({
      ...Object.fromEntries(columns.map(({ name, type }) => [name, type === "INTEGER" ? 0 : "{}"])),
      task_id: id,
      webhook_token: token,
      webhook_secret: secret,
    })}`;
  });

it.effect("the address of a scheduled task and its signing key are secrets too", () =>
  withSecrets(
    Effect.fnUntraced(function* () {
      yield* scheduled("one", "task-token-123456", "task-key-abcdef");
      yield* scheduled("two", "task-token-789012", null);
      assert.strictEqual(
        yield* masked("task-token-123456 task-key-abcdef task-token-789012"),
        `${WITHHELD} ${WITHHELD} ${WITHHELD}`,
      );
    }),
  ),
);

it.effect("while the database cannot be read, the addresses known before stay withheld", () =>
  withSecrets(
    Effect.fnUntraced(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* scheduled("one", "task-token-123456", null);
      assert.strictEqual(yield* masked("task-token-123456"), WITHHELD);
      yield* sql`ALTER TABLE scheduled_tasks RENAME TO away`;
      assert.strictEqual(yield* masked("task-token-123456"), WITHHELD);
    }),
  ),
);

it.effect("the address where a token is exchanged is shown, unless it holds a secret itself", () =>
  withSecrets(
    Effect.fnUntraced(function* (write) {
      yield* write(
        "registration",
        JSON.stringify({
          tokenEndpoint: "https://auth.example.com/oauth/token",
          token_endpoint: "https://auth.example.com/oauth/other",
          secretEndpoint: "https://auth.example.com/hook?key=tok-in-address-1",
          revocationEndpoint: "https://auth.example.com/exchange/tok-in-path-123456",
          clientSecret: "tok-client-123456",
        }),
      );
      const shown = "https://auth.example.com/oauth/token https://auth.example.com/oauth/other";
      assert.strictEqual(yield* masked(shown), shown);
      assert.strictEqual(
        yield* masked("https://auth.example.com/hook?key=tok-in-address-1 tok-client-123456"),
        `${WITHHELD} ${WITHHELD}`,
      );
      assert.strictEqual(
        yield* masked("https://auth.example.com/exchange/tok-in-path-123456 tok-in-path-123456"),
        `${WITHHELD} ${WITHHELD}`,
      );
    }),
  ),
);

it.effect("a stored secret that can no longer be read stays withheld", () =>
  withSecrets(
    Effect.fnUntraced(function* (write) {
      const files = yield* FileSystem.FileSystem;
      const { directory = "" } = yield* ServerSecretStore.ServerSecretStore;
      yield* write("first", "tok-first-123456");
      assert.strictEqual(yield* masked("tok-first-123456"), WITHHELD);
      yield* files.remove(`${directory}/first.bin`);
      yield* files.makeDirectory(`${directory}/first.bin`);
      yield* write("second", "tok-second-123456");
      assert.strictEqual(
        yield* masked("tok-first-123456 tok-second-123456"),
        `${WITHHELD} ${WITHHELD}`,
      );
    }),
  ),
);

it.effect("the logs withhold a secret as soon as they are told of it", () =>
  withSecrets(
    Effect.fnUntraced(function* (write) {
      const logs = yield* LogMask.LogMask;
      const files = yield* FileSystem.FileSystem;
      yield* write("first", "tok-first-123456");
      assert.strictEqual(logs.text("tok-first-123456"), "tok-first-123456");
      yield* logs.refresh;
      assert.strictEqual(logs.text("tok-first-123456"), WITHHELD);

      // Stored in the same tick of the disk's clock: the folder reads as unchanged.
      const { directory = "" } = yield* ServerSecretStore.ServerSecretStore;
      const { mtime } = yield* files.stat(directory);
      const at = Option.getOrThrow(mtime);
      yield* write("second", "tok-second-123456");
      yield* files.utimes(directory, at, at);
      yield* logs.refresh;
      assert.strictEqual(logs.text("tok-second-123456"), WITHHELD);
    }),
  ),
);

it.effect("a read begun before a secret was stored does not put back the mask of before", () =>
  Effect.gen(function* () {
    const listed = yield* Deferred.make<void>();
    const go = yield* Deferred.make<void>();
    let held = false;
    yield* withSecrets(
      Effect.fnUntraced(function* (write) {
        const logs = yield* LogMask.LogMask;
        yield* write("first", "tok-first-123456");
        held = true;
        const slow = yield* Effect.forkChild(logs.refresh);
        yield* Deferred.await(listed);
        held = false;
        yield* write("second", "tok-second-123456");
        yield* logs.refresh;
        yield* Deferred.succeed(go, undefined);
        yield* Fiber.join(slow);
        assert.strictEqual(logs.text("tok-second-123456"), WITHHELD);
        assert.strictEqual(yield* masked("tok-second-123456"), WITHHELD);
      }),
      Effect.suspend(() =>
        held
          ? Effect.andThen(Deferred.succeed(listed, undefined), Deferred.await(go))
          : Effect.void,
      ),
    );
  }),
);

it.effect("what an older read found of the folder does not take the place of a newer one", () =>
  Effect.gen(function* () {
    const listed = yield* Deferred.make<void>();
    const go = yield* Deferred.make<void>();
    let held = false;
    yield* withSecrets(
      Effect.fnUntraced(function* (write) {
        const files = yield* FileSystem.FileSystem;
        const { directory = "" } = yield* ServerSecretStore.ServerSecretStore;
        yield* write("first", "tok-first-123456");
        const at = Option.getOrThrow((yield* files.stat(directory)).mtime);
        held = true;
        const slow = yield* Effect.forkChild(masked("tok-first-123456"));
        yield* Deferred.await(listed);
        held = false;
        // In the same tick of the disk's clock: only the order of the reads tells them apart.
        yield* write("second", "tok-second-123456");
        yield* files.utimes(directory, at, at);
        assert.strictEqual(yield* masked("tok-second-123456"), WITHHELD);
        yield* Deferred.succeed(go, undefined);
        yield* Fiber.join(slow);
        assert.strictEqual(yield* masked("tok-second-123456"), WITHHELD);
      }),
      Effect.suspend(() =>
        held
          ? Effect.andThen(Deferred.succeed(listed, undefined), Deferred.await(go))
          : Effect.void,
      ),
    );
  }),
);
