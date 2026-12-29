import {
  type AppAccountBot,
  type AppCancelSignInResult,
  AppConnectionError,
  type AppDisconnectInput,
  type AppDisconnectResult,
  type AppOwnApp,
  type AppSignIn,
  type AppSignInInput,
} from "@yunoo/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerSettings from "../serverSettings.ts";
import { botsOf, problemOf } from "./AtelierApps.ts";
import * as BotAppAccess from "./BotAppAccess.ts";
import * as ComposioClient from "./ComposioClient.ts";

// While someone is in their browser, then for what Composio has not answered about.
const POLL = Duration.seconds(2);
const RETRY = Duration.minutes(1);
// A sign-in Composio never answers about is given up on after this.
const FORGET_AFTER = Duration.days(3);
// How long the person who cancels waits to know whether it was in time.
const CANCEL_WAIT = Duration.seconds(5);
// How long the end of a sign-in stays known, for a device that was not looking.
const OVER_SHOWN = Duration.minutes(10);

type Pending = ComposioClient.PendingSignIn;
type Over = "connected" | "unfinished" | "failed";

/**
 * Connects accounts and disconnects them. The server follows each sign-in until Composio says how
 * it ended, whoever is looking: every device sees the same one, and a restart goes on with it.
 */
export class AppSignIns extends Context.Service<
  AppSignIns,
  {
    /** The sign-ins now, then again at each change. */
    readonly all: Stream.Stream<ReadonlyArray<AppSignIn>>;
    /**
     * Starts one, or answers with the one waiting for the same account. No bot gets a right on a
     * new account. One that `replaces` another hands it that one's bots, then deletes that one.
     */
    readonly start: (input: AppSignInInput) => Effect.Effect<AppSignIn, AppConnectionError>;
    /** What an app takes that goes through the person's own app at its provider. */
    readonly ownApp: (app: string) => Effect.Effect<AppOwnApp, AppConnectionError>;
    /** Gives up on one. An account connected by then stays, as it would have without this. */
    readonly cancel: (id: string) => Effect.Effect<AppCancelSignInResult>;
    /** Deletes an account at Composio, then its bots' rights, once the person knows which bots. */
    readonly disconnect: (
      input: AppDisconnectInput,
    ) => Effect.Effect<AppDisconnectResult, AppConnectionError>;
  }
>()("yunoo/composio/AppSignIns") {}

const refuse = (reason: AppConnectionError["reason"]) => new AppConnectionError({ reason });
// Only the reason leaves the server: the error's cause can hold the request, and that one the key.
const fromComposio = (error: ComposioClient.ComposioError) =>
  error.reason === "not-connectable" ||
  error.reason === "codes-needed" ||
  error.reason === "refused-codes"
    ? refuse(error.reason)
    : error.reason === "not-ours" || error.reason === "not-found"
      ? refuse("unknown-account")
      : refuse(problemOf(error));

const make = Effect.gen(function* () {
  const composio = yield* ComposioClient.ComposioClient;
  const access = yield* BotAppAccess.BotAppAccess;
  const settings = yield* ServerSettings.ServerSettingsService;

  const over = new Map<string, { readonly at: number; readonly signIn: AppSignIn }>();
  const shown = yield* SubscriptionRef.make<ReadonlyArray<AppSignIn>>([]);
  // One slot: any number of starts and cancellations ask for a single pass.
  const wakes = yield* Queue.sliding<void>(1);

  const find = (id: string) =>
    Effect.map(composio.pending, (list) => list.find((entry) => entry.accountId === id));
  const isLive = (entry: Pending, now: number) =>
    entry.done !== true && entry.canceled !== true && entry.expiresAt > now;
  const shownOf = (entry: Pending, now: number): ReadonlyArray<AppSignIn> => {
    // Left by a version that had no screen for it, given up on, or already said to be over.
    if (entry.app === undefined || entry.url === undefined) return [];
    if (entry.canceled === true || entry.done === true) return [];
    const base = {
      id: entry.accountId,
      app: entry.app,
      ...(entry.replaces === undefined ? {} : { replaces: entry.replaces }),
    };
    return [
      isLive(entry, now)
        ? { ...base, state: "waiting", url: entry.url }
        : { ...base, state: "unanswered" },
    ];
  };

  const publish = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (const [id, { at }] of over) {
      if (now - at > Duration.toMillis(OVER_SHOWN)) over.delete(id);
    }
    const list = [
      ...(yield* composio.pending).flatMap((entry) => shownOf(entry, now)),
      ...[...over.values()].map(({ signIn }) => signIn),
    ];
    const last = yield* SubscriptionRef.get(shown);
    const isNew = (signIn: AppSignIn, index: number) =>
      last[index]?.id !== signIn.id || last[index].state !== signIn.state;
    if (list.length !== last.length || list.some(isNew)) yield* SubscriptionRef.set(shown, list);
  });

  /** Says how a sign-in ended, in place of what an earlier one for the same account said. */
  const end = Effect.fn("AppSignIns.end")(function* (entry: Pending, state: Over) {
    if (entry.app !== undefined) {
      forgetOver(entry.app, entry.replaces);
      over.set(entry.accountId, {
        at: yield* Clock.currentTimeMillis,
        signIn: {
          id: entry.accountId,
          app: entry.app,
          ...(entry.replaces === undefined ? {} : { replaces: entry.replaces }),
          state,
        },
      });
    }
  });
  const forgetOver = (app: string, replaces: string | undefined) => {
    for (const [id, { signIn }] of over) {
      if (signIn.app === app && signIn.replaces === replaces) over.delete(id);
    }
  };

  /** The end of a connected one: the account it replaces goes, its name stays, and that is all. */
  const finish = Effect.fn("AppSignIns.finish")(function* (entry: Pending) {
    yield* composio.takeOver(entry);
    yield* composio.forgetPending(entry.accountId);
  });

  /** The account being disconnected: no right goes to it, nor leaves it, until that is over. */
  let leaving: string | undefined;
  /**
   * Settles a connected account. The one place where bots go from an account to the one connected
   * in its stead. Answers with the sign-in as it ended, or nothing when there is none to end now.
   */
  const connected = Effect.fn("AppSignIns.connected")(
    function* (id: string, account: ComposioClient.ComposioAccount) {
      const entry = yield* find(id);
      // Disconnected while Composio's answer was on its way, or about to be: nothing moves.
      if (entry === undefined || leaving === id) return undefined;
      const { replaces, ...alone } = entry;
      let settled = entry;
      if (replaces !== undefined) {
        if (leaving === replaces) return undefined;
        const [, heir] = yield* composio.successors(replaces);
        if (heir === undefined || heir === id) {
          // Each step can be done again: a server that stops in between takes them from the start.
          // Noted first: from then on, what is taken away on the former account is on this one.
          yield* composio.replace(replaces, id);
          yield* access.move(replaces, id);
        } else {
          // Another sign-in took its place first, and has its bots: this is one more account.
          settled = alone;
        }
      }
      yield* composio.settlePending(settled, account);
      yield* end(settled, "connected");
      yield* publish;
      return settled;
    },
    access.exclusive,
    Effect.uninterruptible,
  );

  const locks = new Map<string, Semaphore.Semaphore>();
  /** Asks Composio where a sign-in stands and acts on it. Fails, changing nothing, with no answer. */
  const step = Effect.fn("AppSignIns.step")(function* (id: string) {
    const lock = locks.get(id) ?? (yield* Semaphore.make(1));
    if (!locks.has(id)) locks.set(id, lock);
    yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const first = yield* find(id);
        if (first === undefined) return;
        if (first.done === true) return yield* finish(first);
        const account = yield* composio.look(id);
        // One that expired since it took another's place, before a stop, has its bots all the same.
        const isHeir =
          first.replaces !== undefined && (yield* composio.successors(first.replaces)).at(1) === id;
        if (Option.isSome(account) && (account.value.status === "connected" || isHeir)) {
          const settled = yield* connected(id, account.value);
          return settled === undefined ? undefined : yield* finish(settled);
        }
        // Read again: it may have been given up on, or disconnected, while Composio answered.
        const entry = yield* find(id);
        if (entry === undefined || leaving === id) return;
        const live = isLive(entry, yield* Clock.currentTimeMillis);
        const pending = Option.isSome(account) && account.value.status === "connecting";
        if (pending && live) return;
        if (Option.isSome(account)) {
          yield* composio.disconnect(id).pipe(
            Effect.catchIf(
              (error) => error.reason === "not-ours",
              () => Effect.void,
            ),
          );
        }
        yield* composio.forgetPending(id);
        // A sign-in Composio dropped on its own once its link was over was not finished either.
        if (entry.canceled !== true) {
          yield* end(entry, pending || (Option.isNone(account) && !live) ? "unfinished" : "failed");
        }
      }),
    );
    if ((yield* find(id)) === undefined) locks.delete(id);
  });

  const tried = new Map<string, number>();
  /** Looks at every sign-in that is due, and answers how long until the next one is. */
  const pass = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const due = (yield* composio.pending).filter(
      (entry) =>
        isLive(entry, now) ||
        now - (tried.get(entry.accountId) ?? -Infinity) >= Duration.toMillis(RETRY),
    );
    yield* Effect.forEach(
      due,
      (entry) => {
        if (!isLive(entry, now)) tried.set(entry.accountId, now);
        return step(entry.accountId).pipe(
          Effect.catchTags({
            // The person may still finish in their browser. Only a key that is gone or refused, for
            // long, says that no answer will come: after a long stop, any other failure says nothing.
            ComposioError: (error) =>
              (error.reason === "no-key" || error.reason === "rejected-key") &&
              now - entry.expiresAt > Duration.toMillis(FORGET_AFTER)
                ? composio.forgetPending(entry.accountId)
                : Effect.void,
            BotAppAccessError: (cause) =>
              Effect.logWarning("Could not hand an account's bots to the one replacing it.", {
                cause,
              }),
          }),
        );
      },
      { concurrency: "unbounded", discard: true },
    );
    yield* publish;
    const left = yield* composio.pending;
    for (const id of tried.keys()) {
      if (!left.some((entry) => entry.accountId === id)) tried.delete(id);
    }
    const after = yield* Clock.currentTimeMillis;
    return left.some((entry) => isLive(entry, after))
      ? Option.some(POLL)
      : left.length > 0 || over.size > 0
        ? Option.some(RETRY)
        : Option.none<Duration.Duration>();
  });
  yield* publish;
  yield* pass.pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Queue.take(wakes),
        onSome: (wait) => Queue.take(wakes).pipe(Effect.timeoutOption(wait), Effect.asVoid),
      }),
    ),
    Effect.tapCause((cause) => Effect.logWarning("Following app sign-ins failed.", { cause })),
    Effect.catchCause(() => Effect.sleep(RETRY)),
    Effect.forever,
    Effect.forkScoped,
  );

  // Two starts at once are one: the second finds the first one waiting.
  const starting = yield* Semaphore.make(1);
  const start = Effect.fn("AppSignIns.start")(
    function* ({ app, replaces, codes }: AppSignInInput) {
      const { appsEnabled } = yield* settings.getSettings.pipe(
        Effect.mapError(() => refuse("storage")),
      );
      if (!appsEnabled) return yield* refuse("off");
      if (replaces !== undefined && (yield* composio.successors(replaces)).length > 1) {
        return yield* refuse("unknown-account");
      }
      const now = yield* Clock.currentTimeMillis;
      const pending = yield* composio.pending;
      const waiting = pending
        .filter((entry) => entry.app === app && entry.replaces === replaces)
        .flatMap((entry) => shownOf(entry, now))
        .find((signIn) => signIn.state === "waiting");
      if (waiting !== undefined) return waiting;
      if (
        replaces !== undefined &&
        pending.some((entry) => entry.done === true && entry.replaces === replaces)
      ) {
        return yield* refuse("unknown-account");
      }
      const entry = yield* composio
        .connect(app, { replaces, codes })
        .pipe(Effect.mapError(fromComposio));
      forgetOver(app, replaces);
      yield* publish;
      yield* Queue.offer(wakes, undefined);
      const signIn = shownOf(entry, now)[0];
      return signIn ?? (yield* refuse("unavailable"));
    },
    // A person whose connection drops finds the sign-in again on any device.
    Effect.uninterruptible,
    starting.withPermits(1),
  );

  /** The sign-ins under way that would replace this account: disconnecting it cancels them. */
  const replacing = (accountId: string) =>
    Effect.map(composio.pending, (pending) =>
      pending
        .filter((entry) => entry.replaces === accountId && entry.done !== true)
        .map((entry) => entry.accountId),
    );
  /** Whether this app has no other account here, connected or about to be. */
  const isLast = Effect.fnUntraced(function* (app: string, accountId: string) {
    const { accounts } = yield* composio.lastKnown;
    const pending = yield* composio.pending;
    const leaving = [accountId, ...(yield* replacing(accountId))];
    return (
      !accounts.some((account) => account.app === app && !leaving.includes(account.id)) &&
      !pending.some((entry) => entry.app === app && !leaving.includes(entry.accountId))
    );
  });
  /** Whether disconnecting this account deletes the codes it uses. False when it is not sure. */
  const isLosingCodes = Effect.fnUntraced(function* (app: string, accountId: string) {
    return (
      (yield* isLast(app, accountId)) &&
      (yield* composio.codesGoWith(app, accountId, yield* replacing(accountId)))
    );
  });
  const appOf = Effect.fnUntraced(function* (accountId: string) {
    const { accounts } = yield* composio.lastKnown;
    // One just connected may not be settled yet.
    return (
      accounts.find((account) => account.id === accountId)?.app ?? (yield* find(accountId))?.app
    );
  });

  const ownApp = Effect.fn("AppSignIns.ownApp")(function* (app: string) {
    const needs = yield* composio.ownApp(app);
    const { accounts } = yield* composio.lastKnown;
    const waiting = (yield* composio.pending).filter(
      (entry) => entry.replaces !== undefined && entry.done !== true,
    );
    const id = accounts.find(
      (account) => account.app === app && !waiting.some((entry) => entry.accountId === account.id),
    )?.id;
    const isLosing = id !== undefined && (yield* isLosingCodes(app, id));
    return isLosing ? { ...needs, codesGoWith: id } : needs;
  }, Effect.mapError(fromComposio));

  const cancel = Effect.fn("AppSignIns.cancel")(function* (id: string) {
    const isConnected = () => over.get(id)?.signIn.state === "connected";
    const entry = yield* find(id);
    if (entry !== undefined && entry.done !== true) {
      yield* composio.cancelPending(id);
      yield* publish;
      yield* step(id).pipe(Effect.timeoutOption(CANCEL_WAIT), Effect.ignore);
      yield* publish;
      yield* Queue.offer(wakes, undefined);
    }
    if (isConnected()) return "connected";
    return (yield* find(id)) === undefined ? "canceled" : "unconfirmed";
  });

  // One at a time: `leaving` holds one account, and a second click finds the first one done.
  const disconnecting = yield* Semaphore.make(1);
  const disconnect = Effect.fn("AppSignIns.disconnect")(
    function* (input: AppDisconnectInput) {
      const { accountId, confirmedBots, confirmedCodes = false } = input;
      /** Its bots now have the account that took its place: the page has to be read again. */
      const isReplaced = Effect.map(composio.successors(accountId), (line) => line.length > 1);
      if (yield* isReplaced) return yield* refuse("unknown-account");
      const bots = access.all.pipe(
        Effect.map((rights): ReadonlyArray<AppAccountBot> => botsOf(rights, accountId)),
        Effect.mapError(() => refuse("storage")),
      );
      const isUntold = (bot: AppAccountBot) => !confirmedBots.includes(bot.id);
      const confirm = (losing: ReadonlyArray<AppAccountBot>, codesGo: boolean) => ({
        _tag: "confirm" as const,
        bots: losing,
        ...(codesGo ? { codesGo } : {}),
      });
      const app = yield* appOf(accountId).pipe(Effect.mapError(fromComposio));
      // The codes only go when the person was told so: here, or by the page.
      const codesGo =
        confirmedCodes ||
        (app !== undefined &&
          (yield* isLosingCodes(app, accountId).pipe(Effect.mapError(fromComposio))));
      const before = yield* bots;
      if (before.some(isUntold) || codesGo !== confirmedCodes) return confirm(before, codesGo);
      // Signing in again to an account that goes away makes no sense: that sign-in goes first.
      for (const entry of yield* composio.pending) {
        if (entry.replaces !== accountId) continue;
        if (entry.done === true) return yield* refuse("unknown-account");
        const outcome = yield* cancel(entry.accountId);
        if (outcome === "connected") return yield* refuse("unknown-account");
        // The person may have finished: the bots would then have the new account.
        if (outcome === "unconfirmed") return yield* refuse("unavailable");
      }
      // Canceling may have waited on Composio: a bot may have been given the account meanwhile, or
      // another one may have taken its place. From here on, none does.
      const now = yield* access.exclusive(
        Effect.gen(function* () {
          if (yield* isReplaced) return yield* refuse("unknown-account");
          const losing = yield* bots;
          if (!losing.some(isUntold)) leaving = accountId;
          return losing;
        }),
      );
      if (now.some(isUntold)) return confirm(now, confirmedCodes);
      const isLastOfApp =
        app !== undefined && (yield* isLast(app, accountId).pipe(Effect.mapError(fromComposio)));
      yield* composio.disconnect(accountId, { keepsCodes: isLastOfApp }).pipe(
        Effect.mapError(fromComposio),
        // Said to be done once no bot has a right on it, not before. A sign-in that was still to
        // settle this account ends with it; a settled one has the former account to delete first.
        Effect.andThen(
          access
            .exclusive(
              Effect.gen(function* () {
                yield* access.forgetAccount(accountId);
                const entry = yield* find(accountId);
                if (entry !== undefined && entry.done !== true) {
                  yield* composio.forgetPending(accountId);
                }
              }),
            )
            .pipe(
              Effect.tapError((cause) =>
                Effect.logWarning("Could not take a disconnected account away from its bots.", {
                  cause,
                }),
              ),
              Effect.mapError(() => refuse("storage")),
            ),
        ),
        // The codes of the person's own app go with its last account, once they know it.
        Effect.andThen(
          isLastOfApp && confirmedCodes ? composio.forgetOwnApp(app, accountId) : Effect.void,
        ),
        Effect.uninterruptible,
      );
      return { _tag: "disconnected" as const };
    },
    (effect) =>
      effect.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            leaving = undefined;
          }),
        ),
        disconnecting.withPermits(1),
      ),
  );

  return AppSignIns.of({ all: SubscriptionRef.changes(shown), start, ownApp, cancel, disconnect });
});

export const layer = Layer.effect(AppSignIns, make);
