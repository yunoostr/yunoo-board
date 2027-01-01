// The keys the owner keeps for bots. Each value is a file of its own among the server's secrets,
// under a random id; what it is called and who gets it is in an index that never holds a value.
import {
  BOT_SECRET_VALUE_MAX_CHARS,
  type Bot,
  BotId,
  type BotList,
  type BotSecret,
  type BotSecretAccess,
  BotSecretAccess as BotSecretAccessSchema,
  BotSecretBotUnavailableError,
  BotSecretChangedError,
  type BotSecretCreateError,
  type BotSecretCreateInput,
  type BotSecretCreateResult,
  type BotSecretDeleteError,
  type BotSecretDeleteInput,
  type BotSecretDeleteResult,
  type BotSecretEffects,
  type BotSecretHolder,
  BotSecretId,
  BotSecretList,
  BotSecretNameTakenError,
  BotSecretNotFoundError,
  BotSecretStorageError,
  type BotSecretUpdateError,
  type BotSecretUpdateInput,
  type BotSecretUpdateResult,
  BotSecretValueInvalidError,
  BotSecretValueTooShortError,
  IsoDateTime,
  type ServerSettings,
} from "@yunoo/contracts";
import { writeFileStringAtomically } from "@yunoo/shared/atomicWrite";
import { botSecretFile, secretPieces } from "@yunoo/shared/heldSecrets";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as BotAccount from "../protect/BotAccount.ts";
import { botProviderInstance } from "../protect/botReadiness.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as Bots from "./Bots.ts";
import { checkedSecretName, secretNameKey } from "./botSecretName.ts";

const INDEX_FILE = "bot-secrets.json";
const READING = "reading of the list of the bots' keys";
const WRITING = "writing of the list of the bots' keys";
const FOLLOWING = "following of the bots for their keys";
const FOLLOW_RETRY = "1 minute";

const StoredSecret = Schema.Struct({
  id: BotSecretId,
  name: Schema.String,
  description: Schema.String,
  access: BotSecretAccessSchema,
  version: Schema.Int,
  createdAt: IsoDateTime,
  valueChangedAt: IsoDateTime,
  /** Names the file of its value. A new value gets a new one. */
  valueId: Schema.String,
});
type StoredSecret = typeof StoredSecret.Type;

const Index = Schema.Struct({
  format: Schema.Literal(1),
  secrets: Schema.Array(StoredSecret),
  /**
   * Values no key has: one about to be written, or replaced. Noted before the file exists, so a
   * server that stops in between still removes it.
   */
  unused: Schema.Array(Schema.String),
});
type Index = typeof Index.Type;
const IndexFile = Schema.fromJsonString(Index);
const decodeIndex = Schema.decodeEffect(IndexFile);
const encodeIndex = Schema.encodeEffect(IndexFile);
const EMPTY: Index = { format: 1, secrets: [], unused: [] };

/** A key as the bot that has it gets it. */
export interface GivenBotSecret {
  readonly id: BotSecretId;
  readonly name: string;
  readonly description: string;
  /** Changes with the value, and says nothing of it. */
  readonly revision: string;
  readonly value: Redacted.Redacted<string>;
  /** The keys of the same name the bot also has access to, and gets this one rather than. */
  readonly insteadOf: ReadonlyArray<BotSecretId>;
}

export class BotSecrets extends Context.Service<
  BotSecrets,
  {
    /** The list now, then again each time it, the bots or the providers change it. */
    readonly list: Stream.Stream<BotSecretList>;
    readonly create: (
      input: BotSecretCreateInput,
    ) => Effect.Effect<BotSecretCreateResult, BotSecretCreateError>;
    readonly update: (
      input: BotSecretUpdateInput,
    ) => Effect.Effect<BotSecretUpdateResult, BotSecretUpdateError>;
    readonly remove: (
      input: BotSecretDeleteInput,
    ) => Effect.Effect<BotSecretDeleteResult, BotSecretDeleteError>;
    /**
     * The keys a bot gets, one per name. Without regard to its provider's variables, which win.
     * None for a bot that is gone or cannot be read.
     */
    readonly of: (
      botId: BotId,
    ) => Effect.Effect<ReadonlyArray<GivenBotSecret>, BotSecretStorageError>;
    /** Now, then again each time a key is added, changed or deleted. */
    readonly changes: Stream.Stream<number>;
  }
>()("yunoo/bots/BotSecrets") {}

/** A bot that exists; `since` is null while its settings cannot be read. */
interface KnownBot {
  readonly id: BotId;
  readonly since: string | null;
}
const sinceOf = (bot: Pick<Bot, "createdAt" | "settingsNotice">) =>
  // Without its settings, its creation date comes from its folder and proves nothing.
  bot.settingsNotice === undefined ? bot.createdAt : null;
const isBotId = Schema.is(BotId);
const knownBots = (list: BotList): ReadonlyArray<KnownBot> => [
  ...list.bots.map((bot) => ({ id: bot.id, since: sinceOf(bot) })),
  // A folder whose name no bot can have, such as a copy, holds none.
  ...list.broken.flatMap(({ id }) => (isBotId(id) ? [{ id, since: null }] : [])),
];

const isHolder = (holder: BotSecretHolder, bot: KnownBot) =>
  holder.id === bot.id && (bot.since === null || holder.since === bot.since);

/** `access` without the bots deleted or made again since. */
const liveAccess = (access: BotSecretAccess, bots: ReadonlyArray<KnownBot>): BotSecretAccess => {
  if (access.type !== "some") return access;
  const kept = access.bots.filter((holder) => bots.some((bot) => isHolder(holder, bot)));
  return kept.length === 0 ? { type: "none" } : { type: "some", bots: kept };
};

const reaches = (access: BotSecretAccess, bot: KnownBot) =>
  access.type === "all" ||
  (access.type === "some" && access.bots.some((holder) => isHolder(holder, bot)));

/** The one rule for which key a bot gets under a name: the one it is named in, else the one for all. */
const secretFor = (
  secrets: ReadonlyArray<StoredSecret>,
  bot: KnownBot,
  name: string,
): StoredSecret | undefined => {
  const named = secrets.filter(
    (secret) => secretNameKey(secret.name) === secretNameKey(name) && reaches(secret.access, bot),
  );
  return named.find((secret) => secret.access.type === "some") ?? named[0];
};

/** What a key that goes from `before` to `after` does, beside the `others`. */
const effectsOf = (
  before: StoredSecret | undefined,
  after: StoredSecret | undefined,
  others: ReadonlyArray<StoredSecret>,
  list: BotList,
): BotSecretEffects => {
  const gets = (secret: StoredSecret | undefined, bot: KnownBot) =>
    secret !== undefined && secretFor([...others, secret], bot, secret.name) === secret;
  const effects = { added: new Array<BotId>(), replaced: new Array<BotId>() };
  const removed = new Array<BotId>();
  for (const bot of knownBots(list)) {
    const { id } = bot;
    const had = gets(before, bot);
    const has = gets(after, bot);
    const isSameName = before?.name === after?.name;
    if (had && !(has && isSameName)) removed.push(id);
    if (!has || after === undefined) continue;
    if (had && isSameName) {
      if (before?.valueId !== after.valueId) effects.replaced.push(id);
    } else if (bot.since !== null) {
      const other = secretFor(others, bot, after.name);
      (other === undefined ? effects.added : effects.replaced).push(id);
    }
  }
  return { ...effects, removed };
};

/** The key that already goes, at the same level, to a bot `secret` names. */
const takenBy = (secret: StoredSecret, others: ReadonlyArray<StoredSecret>) => {
  for (const other of others) {
    if (secretNameKey(other.name) !== secretNameKey(secret.name)) continue;
    if (secret.access.type === "all" && other.access.type === "all") {
      return new BotSecretNameTakenError({ secretId: other.id, botId: null });
    }
    if (secret.access.type !== "some" || other.access.type !== "some") continue;
    const theirs = other.access.bots;
    const shared = secret.access.bots.find((holder) =>
      theirs.some((their) => their.id === holder.id && their.since === holder.since),
    );
    if (shared !== undefined) {
      return new BotSecretNameTakenError({ secretId: other.id, botId: shared.id });
    }
  }
  return undefined;
};

const checkedValue = (value: string) => {
  if (value.length > BOT_SECRET_VALUE_MAX_CHARS) {
    return Effect.fail(new BotSecretValueInvalidError({ reason: "too-long" }));
  }
  // A variable holds no NUL, and with another of these the logs could not withhold the value.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) {
    return Effect.fail(new BotSecretValueInvalidError({ reason: "control-character" }));
  }
  // The logs withhold a value by its lines: one of them at least must be long enough for that.
  return secretPieces([value]).length === 0
    ? Effect.fail(new BotSecretValueTooShortError())
    : Effect.succeed(value);
};

/** The bots of `access`, each the very one the person chose. */
const checkedAccess = (access: BotSecretAccess, before: BotSecretAccess, list: BotList) => {
  if (access.type !== "some") return Effect.succeed(access);
  const bots = new Map(knownBots(list).map((bot) => [bot.id, bot] as const));
  const chosen = [...new Map(access.bots.map((holder) => [holder.id, holder])).values()];
  for (const holder of chosen) {
    const bot = bots.get(holder.id);
    if (bot === undefined || (bot.since !== null && bot.since !== holder.since)) {
      return Effect.fail(new BotSecretBotUnavailableError({ botId: holder.id, reason: "gone" }));
    }
    // One that already has the key keeps it, even while it cannot be read.
    const isKept =
      before.type === "some" &&
      before.bots.some((each) => each.id === holder.id && each.since === holder.since);
    if (bot.since === null && !isKept) {
      return Effect.fail(
        new BotSecretBotUnavailableError({ botId: holder.id, reason: "unreadable" }),
      );
    }
  }
  return Effect.succeed<BotSecretAccess>(
    chosen.length === 0 ? { type: "none" } : { type: "some", bots: chosen },
  );
};

const sameList = Schema.toEquivalence(BotSecretList);

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const store = yield* ServerSecretStore.ServerSecretStore;
  const bots = yield* Bots.Bots;
  const settingsService = yield* ServerSettingsService.ServerSettingsService;
  const botAccount = yield* Effect.serviceOption(BotAccount.BotAccount);
  const random = yield* SecureRandom.SecureRandom;
  const windows = (yield* HostProcess.Platform) === "win32";
  const indexPath = path.join(stateDir, INDEX_FILE);

  const version = yield* SubscriptionRef.make(0);
  const changed = SubscriptionRef.update(version, (count) => count + 1);
  // One operation at a time, reads too: a value never goes missing under one.
  const exclusive = (yield* Semaphore.make(1)).withPermits(1);

  // On Windows, a file another program holds open cannot be replaced or removed.
  const isHeld = (error: PlatformError.PlatformError) =>
    error.reason._tag === "Busy" || (windows && error.reason._tag === "PermissionDenied");
  /** What already failed, said once until it works again. */
  const said = new Set<string>();
  const sayOnce = (what: string, reason: string) =>
    Effect.suspend(() => {
      if (said.has(what)) return Effect.void;
      said.add(what);
      return Effect.logWarning(`the ${what} failed; not said again until it works`, { reason });
    });
  const works = (what: string) => Effect.sync(() => void said.delete(what));
  const indexFailed = (what: string) => (cause: PlatformError.PlatformError | Schema.SchemaError) =>
    Effect.andThen(
      // What a decoding error quotes of the file is the owner's: only its kind is logged.
      sayOnce(what, PlatformError.isPlatformError(cause) ? cause.reason._tag : cause._tag),
      Effect.fail(
        new BotSecretStorageError({
          reason: PlatformError.isPlatformError(cause) && isHeld(cause) ? "busy" : "unavailable",
        }),
      ),
    );
  const valueFailed = (error: ServerSecretStore.SecretStoreError) =>
    new BotSecretStorageError({
      reason:
        "cause" in error && PlatformError.isPlatformError(error.cause) && isHeld(error.cause)
          ? "busy"
          : "unavailable",
    });
  const unavailable = () => new BotSecretStorageError({ reason: "unavailable" });

  const readIndex: Effect.Effect<Index, BotSecretStorageError> = fs.readFileString(indexPath).pipe(
    Effect.flatMap(decodeIndex),
    Effect.catch((error) =>
      PlatformError.isPlatformError(error) && error.reason._tag === "NotFound"
        ? Effect.succeed(EMPTY)
        : indexFailed(READING)(error),
    ),
    Effect.tap(works(READING)),
  );
  const writeIndex = (index: Index) =>
    encodeIndex(index).pipe(
      Effect.flatMap((contents) => writeFileStringAtomically({ filePath: indexPath, contents })),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.catch(indexFailed(WRITING)),
      Effect.tap(works(WRITING)),
    );

  /** Removes the values no key has. Those that stay are tried again at the next change or start. */
  const sweep = Effect.fn("BotSecrets.sweep")(function* (unused: ReadonlyArray<string>) {
    const left = yield* Effect.forEach(unused, (valueId) =>
      store.remove(botSecretFile(valueId)).pipe(
        Effect.as<ReadonlyArray<string>>([]),
        Effect.catch((error) =>
          Effect.as(
            Effect.logWarning("a value no key has could not be removed yet", {
              reason: error._tag,
            }),
            [valueId],
          ),
        ),
      ),
    );
    return left.flat();
  });

  /** Saves `next` with a value of its own, which takes the place of `old`. */
  const saveWithValue = Effect.fn("BotSecrets.saveWithValue")(function* (
    index: Index,
    next: (valueId: string) => ReadonlyArray<StoredSecret>,
    value: string,
    old?: string,
  ) {
    const valueId = yield* random.uuidV4().pipe(Effect.mapError(unavailable));
    const unused = yield* sweep(index.unused);
    yield* writeIndex({ ...index, unused: [...unused, valueId] });
    yield* store
      .set(botSecretFile(valueId), new TextEncoder().encode(value))
      .pipe(Effect.mapError(valueFailed));
    const replaced = old === undefined ? unused : [...unused, old];
    yield* writeIndex({ ...index, secrets: next(valueId), unused: replaced });
    if (old !== undefined) yield* sweep([old]);
  });

  const valueOf = (secret: StoredSecret) =>
    store
      .get(botSecretFile(secret.valueId))
      .pipe(
        Effect.map(Option.map((bytes) => new TextDecoder().decode(bytes))),
        Effect.map(Option.filter((value) => value !== "")),
      );

  const shown = Effect.fn("BotSecrets.shown")(function* (
    secret: StoredSecret,
    all: ReadonlyArray<StoredSecret>,
    list: BotList,
    settings: ServerSettings,
  ) {
    const value = yield* valueOf(secret).pipe(
      Effect.map((found): BotSecret["value"] => (Option.isSome(found) ? "kept" : "missing")),
      Effect.orElseSucceed((): BotSecret["value"] => "unreadable"),
    );
    // Protected bots get none of their provider's variables: nothing stands before their keys.
    const isProtected = Option.isSome(botAccount) && (yield* botAccount.value.isOn);
    const { valueId: _, ...rest } = secret;
    return {
      ...rest,
      value,
      overriddenFor: list.bots
        .filter(
          (bot) =>
            !isProtected &&
            secretFor(all, { id: bot.id, since: sinceOf(bot) }, secret.name) === secret &&
            (botProviderInstance(bot, settings).environment ?? []).some(
              (variable) => secretNameKey(variable.name) === secretNameKey(secret.name),
            ),
        )
        .map((bot) => bot.id),
    } satisfies BotSecret;
  });

  /**
   * What a change starts from. `index` keeps each access as saved, and is what a change writes
   * back: a bot can be missing only because the disk of the bots is not there yet. `live` is a key
   * with its access as it is now.
   */
  const state = Effect.gen(function* () {
    const index = yield* readIndex;
    const list = yield* bots.list.pipe(Effect.mapError(unavailable));
    const settings = yield* settingsService.getSettings.pipe(Effect.mapError(unavailable));
    const known = knownBots(list);
    const live = (secret: StoredSecret): StoredSecret => ({
      ...secret,
      access: liveAccess(secret.access, known),
    });
    return { index, live, list, settings };
  });
  const now = Effect.map(DateTime.now, DateTime.formatIso);

  const create = Effect.fn("BotSecrets.create")(
    function* (input: BotSecretCreateInput) {
      const name = yield* checkedSecretName(input.name);
      const value = yield* checkedValue(Redacted.value(input.value));
      const { index, live, list, settings } = yield* state;
      const access = yield* checkedAccess(input.access, { type: "none" }, list);
      const id = BotSecretId.make(yield* random.uuidV4().pipe(Effect.mapError(unavailable)));
      const at = yield* now;
      const added: Omit<StoredSecret, "valueId"> = {
        id,
        name,
        description: input.description.trim(),
        access,
        version: 1,
        createdAt: at,
        valueChangedAt: at,
      };
      const taken = takenBy({ ...added, valueId: "" }, index.secrets);
      if (taken !== undefined) return yield* taken;
      let saved: StoredSecret = { ...added, valueId: "" };
      yield* saveWithValue(
        index,
        (valueId) => {
          saved = { ...added, valueId };
          return [...index.secrets, saved];
        },
        value,
      );
      yield* changed;
      return {
        secret: yield* shown(saved, [...index.secrets.map(live), saved], list, settings),
        effects: effectsOf(undefined, saved, index.secrets.map(live), list),
      };
    },
    exclusive,
    // A caller that hangs up does not stop it halfway.
    Effect.uninterruptible,
  );

  const find = Effect.fn("BotSecrets.find")(function* (
    secrets: ReadonlyArray<StoredSecret>,
    input: BotSecretDeleteInput,
  ) {
    const secret = secrets.find((each) => each.id === input.id);
    if (secret === undefined) return yield* new BotSecretNotFoundError();
    if (secret.version !== input.version) return yield* new BotSecretChangedError();
    return secret;
  });

  const update = Effect.fn("BotSecrets.update")(
    function* (input: BotSecretUpdateInput) {
      const { index, live, list, settings } = yield* state;
      const before = yield* find(index.secrets, input);
      const others = index.secrets.filter((each) => each !== before);
      // A name kept before it was reserved does not stop the rest from changing.
      const name =
        input.name === undefined || input.name.trim() === before.name
          ? before.name
          : yield* checkedSecretName(input.name);
      const value =
        input.value === undefined ? undefined : yield* checkedValue(Redacted.value(input.value));
      const access =
        input.access === undefined
          ? before.access
          : yield* checkedAccess(input.access, before.access, list);
      const after: StoredSecret = {
        ...before,
        name,
        access,
        description: input.description?.trim() ?? before.description,
        version: before.version + 1,
        ...(value === undefined ? {} : { valueChangedAt: yield* now }),
      };
      const taken = takenBy(after, others);
      if (taken !== undefined) return yield* taken;
      const effects = (next: StoredSecret) =>
        effectsOf(live(before), live(next), others.map(live), list);
      const { removed } = effects(after);
      if (removed.some((id) => !input.confirmedRemoving.includes(id))) {
        return { _tag: "confirm" as const, removing: removed };
      }
      let saved = after;
      const withSaved = () => index.secrets.map((each) => (each === before ? saved : each));
      if (value === undefined) {
        yield* writeIndex({ ...index, secrets: withSaved() });
      } else {
        yield* saveWithValue(
          index,
          (valueId) => {
            saved = { ...after, valueId };
            return withSaved();
          },
          value,
          before.valueId,
        );
      }
      yield* changed;
      const shownSecret = live(saved);
      return {
        _tag: "saved" as const,
        secret: yield* shown(shownSecret, [...others.map(live), shownSecret], list, settings),
        effects: effects(saved),
      };
    },
    exclusive,
    Effect.uninterruptible,
  );

  const remove = Effect.fn("BotSecrets.remove")(
    function* (input: BotSecretDeleteInput) {
      const { index, live, list } = yield* state;
      const before = yield* find(index.secrets, input);
      const others = index.secrets.filter((each) => each !== before);
      // The value first: a key leaves the list only once its value is gone.
      yield* store.remove(botSecretFile(before.valueId)).pipe(Effect.mapError(valueFailed));
      yield* writeIndex({ ...index, secrets: others }).pipe(
        // The key is still listed, now without its value.
        Effect.onError(() => changed),
      );
      yield* changed;
      return { effects: effectsOf(live(before), undefined, others.map(live), list) };
    },
    exclusive,
    Effect.uninterruptible,
  );

  const of = Effect.fn("BotSecrets.of")(function* (botId: BotId) {
    const { index, live, list } = yield* state;
    const secrets = index.secrets.map(live);
    const bot = list.bots.find((each) => each.id === botId);
    const since = bot === undefined ? null : sinceOf(bot);
    if (since === null) return [];
    const known = { id: botId, since };
    const given = yield* Effect.forEach(
      secrets.filter((secret) => secretFor(secrets, known, secret.name) === secret),
      (secret) =>
        valueOf(secret).pipe(
          Effect.mapError(valueFailed),
          Effect.map(
            Option.map((value): GivenBotSecret => ({
              id: secret.id,
              name: secret.name,
              description: secret.description,
              revision: secret.valueId,
              value: Redacted.make(value),
              insteadOf: secrets.flatMap((other) =>
                other !== secret &&
                secretNameKey(other.name) === secretNameKey(secret.name) &&
                reaches(other.access, known)
                  ? [other.id]
                  : [],
              ),
            })),
          ),
        ),
    );
    // One whose value is missing is left out, and the key of the same name for all with it.
    return given.flatMap(Option.toArray);
  }, exclusive);

  const listNow = state.pipe(
    Effect.flatMap(({ index, live, list, settings }) => {
      const secrets = index.secrets.map(live);
      return Effect.forEach(secrets, (secret) => shown(secret, secrets, list, settings));
    }),
    exclusive,
    Effect.map((secrets): BotSecretList => ({
      _tag: "ready",
      secrets: secrets.toSorted(
        (a, b) => a.name.localeCompare(b.name) || a.createdAt.localeCompare(b.createdAt),
      ),
    })),
    Effect.orElseSucceed((): BotSecretList => ({ _tag: "unreadable" })),
  );

  // Subscribed before the first reading, so no change falls between the two.
  const list = Stream.unwrap(
    Effect.map(settingsService.subscribeChanges, (settingsChanges) =>
      SubscriptionRef.changes(version).pipe(
        Stream.merge(Stream.retry(bots.events, Schedule.spaced(FOLLOW_RETRY))),
        Stream.merge(settingsChanges),
        // The retry never ends, so nothing fails past it.
        Stream.orDie,
      ),
    ),
  ).pipe(
    Stream.mapEffect(() => listNow),
    Stream.changesWith(sameList),
  );

  // Reading already leaves out a bot that is gone. Its access is erased too, so that its folder,
  // put back later with the same date, does not bring it back.
  const forget = Effect.fn("BotSecrets.forget")(
    function* (isGone: (holder: BotSecretHolder) => boolean) {
      const index = yield* readIndex;
      const secrets = index.secrets.map((secret): StoredSecret => {
        if (secret.access.type !== "some" || !secret.access.bots.some(isGone)) return secret;
        const kept = secret.access.bots.filter((holder) => !isGone(holder));
        return {
          ...secret,
          access: kept.length === 0 ? { type: "none" } : { type: "some", bots: kept },
        };
      });
      if (secrets.every((secret, at) => secret === index.secrets[at])) return;
      yield* writeIndex({ ...index, secrets });
      yield* changed;
    },
    exclusive,
    Effect.uninterruptible,
  );
  const wasMadeAgain = (bot: Bot) => (holder: BotSecretHolder) =>
    holder.id === bot.id && !isHolder(holder, { id: bot.id, since: sinceOf(bot) });

  const start = Effect.gen(function* () {
    const index = yield* readIndex;
    if (index.unused.length === 0) return;
    yield* writeIndex({ ...index, unused: yield* sweep(index.unused) });
  }).pipe(exclusive, Effect.uninterruptible);
  // An unreadable list is logged where it is read, and must not keep the server from starting.
  yield* Effect.ignore(start);

  yield* bots.events.pipe(
    Stream.tap(() => works(FOLLOWING)),
    Stream.runForEach((event) => {
      switch (event.type) {
        case "removed":
          return forget((holder) => holder.id === event.id);
        case "upserted":
          return forget(wasMadeAgain(event.bot));
        case "snapshot": {
          const known = knownBots(event.list);
          // No bot at all may be a disk not yet there: nothing is taken away.
          if (known.length === 0) return Effect.void;
          return forget((holder) => !known.some((bot) => isHolder(holder, bot)));
        }
      }
    }),
    Effect.tapError((error) =>
      // A failure of the list is said where it is read or written.
      error._tag === "BotSecretStorageError" ? Effect.void : sayOnce(FOLLOWING, error._tag),
    ),
    Effect.retry(Schedule.spaced(FOLLOW_RETRY)),
    Effect.ignore,
    Effect.forkScoped,
  );

  return BotSecrets.of({
    list,
    create,
    update,
    remove,
    of,
    changes: SubscriptionRef.changes(version),
  });
});

export const layer = Layer.effect(BotSecrets, make);
