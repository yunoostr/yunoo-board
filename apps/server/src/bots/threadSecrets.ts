// Which keys of its bot a thread's agent gets, and when it must let go of them. The one rule for
// what the instructions say, what the agent starts with and what stops a session.
// @effect-diagnostics nodeBuiltinImport:off -- a synchronous hash, with nothing to fail.
import * as NodeCrypto from "node:crypto";

import { type BotId, BotSecretStorageError, type ProviderInstanceId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import { savedInstance } from "../protect/botReadiness.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Bots from "./Bots.ts";
import { secretNameKey } from "./botSecretName.ts";
import * as BotSecrets from "./BotSecrets.ts";

/** The agents Yunoo hands a bot's keys to. On another one, a bot gets none and is told of none. */
const DRIVERS_WITH_SECRETS: ReadonlySet<string> = new Set(["claudeAgent", "omp", "codex"]);

/** The keys a bot's thread gets on a provider: a variable that provider already sets wins. */
export const threadSecrets = Effect.fn("threadSecrets")(function* (input: {
  readonly botId: BotId;
  readonly instanceId: ProviderInstanceId;
  /** It runs under the bots' account, which gets none of the provider's variables. */
  readonly asBots: boolean;
}) {
  const secrets = yield* BotSecrets.BotSecrets;
  const { getSettings } = yield* ServerSettings.ServerSettingsService;
  const { providerInstances } = yield* getSettings.pipe(
    Effect.mapError(() => new BotSecretStorageError({ reason: "unavailable" })),
  );
  const instance = savedInstance(providerInstances, input.instanceId);
  if (!DRIVERS_WITH_SECRETS.has(instance.driver)) return [];
  const set = new Set(
    input.asBots ? [] : (instance.environment ?? []).map(({ name }) => secretNameKey(name)),
  );
  return (yield* secrets.of(input.botId)).filter(({ name }) => !set.has(secretNameKey(name)));
});

/** Changes with what the agent gets and is told, and says nothing of a value. None without a key. */
export const secretsRevision = (secrets: ReadonlyArray<BotSecrets.GivenBotSecret>) =>
  secrets.length === 0
    ? undefined
    : NodeCrypto.createHash("sha256")
        .update(
          JSON.stringify(
            secrets.map(({ name, description, revision }) => [name, description, revision]),
          ),
        )
        .digest("hex")
        .slice(0, 16);

/** A key an agent's process started with. */
export type HeldSecret = Pick<BotSecrets.GivenBotSecret, "id" | "name">;

/**
 * Whether the owner took back from the bot one of the keys its agent holds. Another value, or
 * another key under the same name, takes nothing back; nor does a bot or a list that cannot be
 * read, which proves nothing. No bot at all may be a disk not yet there.
 */
export const wasSecretTaken = Effect.fn("wasSecretTaken")(
  function* (botId: BotId, held: ReadonlyArray<HeldSecret>) {
    if (held.length === 0) return false;
    const list = yield* (yield* Bots.Bots).list;
    const isUnreadable =
      (list.bots.length === 0 && list.broken.length === 0) ||
      list.broken.some(({ id }) => id === botId) ||
      list.bots.some(({ id, settingsNotice }) => id === botId && settingsNotice !== undefined);
    if (isUnreadable) return false;
    const given = yield* (yield* BotSecrets.BotSecrets).of(botId);
    return held.some(
      ({ id, name }) =>
        !given.some((key) => (key.id === id ? key.name === name : key.insteadOf.includes(id))),
    );
  },
  Effect.orElseSucceed(() => false),
);
