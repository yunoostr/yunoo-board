import {
  type BotId,
  type ComposioApps,
  ComposioKeyError,
  type ComposioSetKeyInput,
  type ComposioSetKeyResult,
  type ComposioStatus,
} from "@yunoo/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as Bots from "../bots/Bots.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AppCalls from "./AppCalls.ts";
import * as BotAppAccess from "./BotAppAccess.ts";
import * as ComposioClient from "./ComposioClient.ts";
import type * as ComposioKeyStore from "./ComposioKeyStore.ts";

// The whole reading of the accounts, however many pages it takes.
const ACCOUNTS_TIMEOUT = Duration.seconds(30);
// Names are a comfort: the catalog is long, and the apps show under their slug without it.
const NAMES_TIMEOUT = Duration.seconds(8);
// An open page asks again by itself after an outage.
const STALE_RETRY = Duration.seconds(30);
// Composio's keys are printable and far shorter; a header takes nothing else.
const KEY = /^[\x21-\x7e]{1,512}$/;
// A Composio Connect key: it serves one person's assistant and opens no project.
const CONNECT_KEY = /^ck_/i;

const NOTHING: ComposioApps = { apps: [], expired: 0 };

/** The Composio key as the owner manages it. The key goes in and never comes out. */
export class ComposioConnection extends Context.Service<
  ComposioConnection,
  {
    /** The state now, then again each time the key changes. */
    readonly status: Stream.Stream<ComposioStatus>;
    /**
     * Asks Composio about the key, then saves it. A key that takes apps from bots is saved only
     * once `confirmedLosing` names every account each of them loses.
     */
    readonly setKey: (
      input: ComposioSetKeyInput,
    ) => Effect.Effect<ComposioSetKeyResult, ComposioKeyError>;
    /** Forgets the key. The accounts stay at Composio and the bots' rights here, for its return. */
    readonly disconnect: Effect.Effect<void, ComposioKeyError>;
  }
>()("yunoo/composio/ComposioConnection") {}

const storage = () => new ComposioKeyError({ reason: "storage" });
const fromStore = (error: ComposioKeyStore.ComposioKeyStoreError) =>
  new ComposioKeyError({ reason: error.reason === "busy" ? "file-busy" : "storage" });
// Only the reason leaves: the error's cause can hold the request, and the request the key.
const fromComposio = (error: ComposioClient.ComposioError) => {
  switch (error.reason) {
    case "rejected-key":
    case "missing-permission":
    case "limit":
      return new ComposioKeyError({ reason: error.reason });
    case "used-up":
      return new ComposioKeyError({ reason: "limit" });
    default:
      return new ComposioKeyError({ reason: "unavailable" });
  }
};

const make = Effect.gen(function* () {
  const composio = yield* ComposioClient.ComposioClient;
  const access = yield* BotAppAccess.BotAppAccess;
  const calls = yield* AppCalls.AppCalls;
  const bots = yield* Bots.Bots;
  const settings = yield* ServerSettings.ServerSettingsService;
  // A new key and a removal never cross, nor two new keys.
  const changing = yield* Semaphore.make(1);
  // Held while a key is written or removed: whoever asks for the state then waits for the outcome.
  const writing = yield* Semaphore.make(1);
  const changes = yield* SubscriptionRef.make(0);
  const changed = SubscriptionRef.update(changes, (count) => count + 1);

  const linkedOf = (
    accounts: ReadonlyArray<ComposioClient.ComposioAccount>,
    catalog: ReadonlyArray<ComposioClient.ComposioApp>,
  ): ComposioApps => {
    const byApp = Map.groupBy(
      accounts.filter((account) => account.status === "connected"),
      (account) => account.app,
    );
    const known = new Map(catalog.map((app) => [app.slug, app]));
    const rank = (slug: string) => known.get(slug)?.rank ?? Number.MAX_SAFE_INTEGER;
    return {
      apps: [...byApp]
        .toSorted(([left], [right]) => rank(left) - rank(right) || left.localeCompare(right))
        .map(([slug, own]) => ({
          slug,
          name: known.get(slug)?.name || slug,
          accounts: own.length,
          label: own.length === 1 ? (own[0]?.label ?? null) : null,
        })),
      expired: accounts.filter((account) => account.status === "expired").length,
    };
  };
  /** The catalog that names these accounts' apps; null when there is none to name, or no answer. */
  const namesFor = (
    accounts: ReadonlyArray<ComposioClient.ComposioAccount>,
    catalog: ComposioClient.ComposioClient["Service"]["apps"],
  ) =>
    accounts.some((account) => account.status === "connected")
      ? catalog.pipe(
          Effect.timeout(NAMES_TIMEOUT),
          Effect.orElseSucceed(() => null),
        )
      : Effect.succeed(null);

  const callsThisMonth = Clock.currentTimeMillis.pipe(
    Effect.map((millis) =>
      DateTime.toEpochMillis(
        DateTime.startOf(
          DateTime.makeZonedUnsafe(millis, { timeZone: DateTime.zoneMakeLocal() }),
          "month",
        ),
      ),
    ),
    Effect.flatMap(calls.callsSince),
    Effect.orElseSucceed(() => null),
  );

  /** No key to ask about: none is saved, or its file cannot be read. */
  const withoutKey = (error: ComposioClient.ComposioError) =>
    Effect.map(callsThisMonth, (count): ComposioStatus => ({
      state: error.reason === "no-key" ? "none" : "unreadable",
      keySavedAt: null,
      linked: NOTHING,
      callsThisMonth: count,
    }));

  /** The saved key and what was last read with it, before Composio says anything. */
  const remembered = Effect.gen(function* () {
    const known = yield* composio.lastKnown;
    return {
      state: "checking",
      keySavedAt: known.keySavedAt,
      linked: linkedOf(known.accounts, known.apps),
      callsThisMonth: yield* callsThisMonth,
    } satisfies ComposioStatus;
  });

  /** What Composio answers now about the saved key. */
  const asked: Effect.Effect<ComposioStatus> = Effect.gen(function* () {
    const known = yield* remembered;
    const answer = yield* composio.accounts.pipe(
      Effect.timeoutOrElse({
        duration: ACCOUNTS_TIMEOUT,
        orElse: () => Effect.succeed({ accounts: [], stale: true }),
      }),
      Effect.map((read) => (read.stale ? ("stale" as const) : read.accounts)),
      Effect.catchIf(
        (error) => error.reason === "rejected-key" || error.reason === "missing-permission",
        (error) =>
          Effect.succeed(
            error.reason === "rejected-key"
              ? ("rejected-key" as const)
              : ("missing-permission" as const),
          ),
      ),
    );
    if (typeof answer === "string") return { ...known, state: answer };
    const names = yield* namesFor(answer, composio.apps);
    return { ...known, state: "connected" as const, linked: linkedOf(answer, names ?? []) };
  }).pipe(Effect.catchTags({ ComposioError: withoutKey }));

  const statusNow: Stream.Stream<ComposioStatus> = Stream.unwrap(
    Effect.gen(function* () {
      const checking: ComposioStatus = yield* writing.withPermits(1)(remembered);
      const answers = Stream.fromEffect(asked).pipe(
        Stream.repeat(Schedule.spaced(STALE_RETRY)),
        Stream.takeUntil((status) => status.state !== "stale"),
      );
      return Stream.concat(Stream.succeed(checking), answers);
    }).pipe(
      Effect.catchTags({
        ComposioError: (error) => Effect.map(withoutKey(error), Stream.succeed),
      }),
    ),
  );
  // A device that only reads gets the state: which apps, not whose accounts.
  const status = SubscriptionRef.changes(changes).pipe(
    Stream.switchMap(() => statusNow),
    Stream.map((now): ComposioStatus => ({
      ...now,
      linked: { ...now.linked, apps: now.linked.apps.map((app) => ({ ...app, label: null })) },
    })),
  );

  /**
   * Every bot with a right on an app account, under this key or an earlier one. One whose file or
   * settings cannot be read keeps its rights, so it counts too.
   */
  const rights = Effect.gen(function* () {
    const names = new Map((yield* bots.list).bots.map((bot) => [bot.id, bot.name]));
    const held = new Map<BotId, Array<string>>();
    for (const { botId, accountId } of yield* access.all) {
      held.set(botId, [...(held.get(botId) ?? []), accountId]);
    }
    return [...held].map(([id, accountIds]) => ({ id, name: names.get(id) ?? id, accountIds }));
  }).pipe(
    // Without the rights, nobody can say who loses what: nothing is saved.
    Effect.mapError(storage),
  );

  /** The bots the key's accounts leave without an app they may use, each with those accounts. */
  const losses = Effect.fn("ComposioConnection.losses")(function* (
    held: ReadonlyArray<{
      readonly id: BotId;
      readonly name: string;
      readonly accountIds: ReadonlyArray<string>;
    }>,
    next: ReadonlyArray<ComposioClient.ComposioAccount>,
  ) {
    const kept = new Set(next.map((account) => account.id));
    // An account already gone from Composio is no loss of this key. With no key in use, or
    // nothing read with it yet, every right counts; a project read as empty has none to lose.
    const existing = yield* composio.lastKnown.pipe(
      Effect.map((known) =>
        known.keySavedAt === null && known.accounts.length === 0
          ? null
          : new Set(known.accounts.map((account) => account.id)),
      ),
      Effect.orElseSucceed(() => null),
    );
    const isLost = (id: string) => !kept.has(id) && (existing === null || existing.has(id));
    return held
      .map((bot) => ({ ...bot, accountIds: bot.accountIds.filter(isLost) }))
      .filter((bot) => bot.accountIds.length > 0);
  });

  const setKey = Effect.fn("ComposioConnection.setKey")(function* (input: ComposioSetKeyInput) {
    const { appsEnabled } = yield* settings.getSettings.pipe(Effect.mapError(storage));
    if (!appsEnabled) return yield* new ComposioKeyError({ reason: "off" });
    const key = Redacted.value(input.key).trim();
    // Neither is a project key, so neither is sent to Composio.
    if (CONNECT_KEY.test(key)) return yield* new ComposioKeyError({ reason: "connect-key" });
    if (!KEY.test(key)) return yield* new ComposioKeyError({ reason: "rejected-key" });

    const accounts = yield* composio.check(key).pipe(
      Effect.timeoutOption(ACCOUNTS_TIMEOUT),
      Effect.mapError(fromComposio),
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(new ComposioKeyError({ reason: "unavailable" })),
          onSome: Effect.succeed,
        }),
      ),
    );
    // Everything that waits on Composio comes before the save: until then, a cancellation
    // changes nothing, and after it there is nothing left to wait for.
    const apps = yield* namesFor(accounts, composio.checkApps(key));
    const held = yield* rights;
    const lost = yield* losses(held, accounts);
    const isConfirmed = (botId: BotId, accountId: string) =>
      input.confirmedLosing.some((each) => each.botId === botId && each.accountId === accountId);
    if (lost.some((bot) => bot.accountIds.some((id) => !isConfirmed(bot.id, id)))) {
      return { _tag: "confirm" as const, bots: lost };
    }
    yield* composio
      .adopt(key, { accounts, apps })
      .pipe(
        Effect.mapError(fromStore),
        Effect.andThen(changed),
        writing.withPermits(1),
        Effect.uninterruptible,
      );
    const usable = new Set(
      accounts.filter((account) => account.status === "connected").map((account) => account.id),
    );
    return {
      _tag: "saved" as const,
      linked: linkedOf(accounts, apps ?? []),
      botsHaveAccess: held.some((bot) => bot.accountIds.some((id) => usable.has(id))),
    };
  }, changing.withPermits(1));

  const disconnect = composio.forget.pipe(
    Effect.mapError(fromStore),
    Effect.andThen(changed),
    writing.withPermits(1),
    Effect.uninterruptible,
    changing.withPermits(1),
  );

  return ComposioConnection.of({ status, setKey, disconnect });
});

export const layer = Layer.effect(ComposioConnection, make);
