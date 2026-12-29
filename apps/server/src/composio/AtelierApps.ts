import {
  AppAccessError,
  type AppAccountBot,
  type AppAccounts,
  type AppActions,
  AppsError,
  type AppsCatalog,
  type AppSetAccessInput,
  type AppsProblem,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Bots from "../bots/Bots.ts";
import * as ServerSettings from "../serverSettings.ts";
import { appCategories } from "./appCategories.ts";
import * as BotAppAccess from "./BotAppAccess.ts";
import * as ComposioClient from "./ComposioClient.ts";

// A row shows one line; the whole catalog travels in one answer.
const DESCRIPTION_LENGTH = 140;
// Composio lists itself: its key is set elsewhere, and its tools are never handed to a bot.
const COMPOSIO = "composio";

/** What the Atelier shows of the apps bots can use. Composio's own errors stay here. */
export class AtelierApps extends Context.Service<
  AtelierApps,
  {
    readonly catalog: Effect.Effect<AppsCatalog>;
    /** The accounts connected here, each with the bots that may use it. */
    readonly accounts: Effect.Effect<AppAccounts, AppsError>;
    /** What each level lets a bot do on an app, told apart by the rule that checks every call. */
    readonly actions: (app: string) => Effect.Effect<AppActions>;
    /**
     * Gives a bot a right on an account, changes it or takes it away, and answers with the
     * account's bots. It holds from the bot's next call, in a session already open too. Taking away
     * never waits on Composio. On an account connected again since the page was read, less access
     * applies to the account that took its place, and more is refused.
     */
    readonly setAccess: (
      input: AppSetAccessInput,
    ) => Effect.Effect<ReadonlyArray<AppAccountBot>, AppAccessError>;
  }
>()("yunoo/composio/AtelierApps") {}

export const problemOf = (error: ComposioClient.ComposioError): AppsProblem => {
  switch (error.reason) {
    case "no-key":
    case "rejected-key":
    case "missing-permission":
    case "limit":
      return error.reason;
    case "used-up":
      return "limit";
    default:
      return "unavailable";
  }
};

export const iso = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis));

/** On one line, cut between two words. */
const shortDescription = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= DESCRIPTION_LENGTH) return line;
  const cut = line.slice(0, DESCRIPTION_LENGTH);
  const space = cut.lastIndexOf(" ");
  return `${(space > DESCRIPTION_LENGTH / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "")}…`;
};

export const botsOf = (rights: ReadonlyArray<BotAppAccess.AppRight>, accountId: string) =>
  rights
    .filter((right) => right.accountId === accountId)
    .map((right): AppAccountBot => ({
      id: right.botId,
      access: right.access,
      ...(right.waiting ? { waiting: true as const } : {}),
    }));

/** As the Atelier shows an account; null when it is not connected yet, or never was. */
export const STATUS = {
  connected: "connected",
  expired: "expired",
  revoked: "stopped",
  disabled: "stopped",
  connecting: null,
  failed: null,
} as const satisfies Record<ComposioClient.ComposioAccountStatus, string | null>;

/** Whether the Atelier lists the account. */
export const isShown = ({ status }: ComposioClient.ComposioAccount) => STATUS[status] !== null;

const make = Effect.gen(function* () {
  const composio = yield* ComposioClient.ComposioClient;
  const access = yield* BotAppAccess.BotAppAccess;
  const bots = yield* Bots.Bots;
  const settings = yield* ServerSettings.ServerSettingsService;

  const catalog = composio.apps.pipe(
    Effect.map((apps): AppsCatalog => ({
      apps: apps
        .filter((app) => app.slug !== COMPOSIO)
        .map((app) => ({
          slug: app.slug,
          name: app.name,
          description: shortDescription(app.description),
          categories: appCategories(app.categories),
          ...(app.connection === "own-app" ? { ownApp: true as const } : {}),
          ...(app.connection === "key" || app.connection === "none"
            ? { noSignIn: true as const }
            : {}),
          ...(app.darkLogo ? { darkLogo: true as const } : {}),
        })),
    })),
    Effect.catchTags({
      ComposioError: (error) =>
        Effect.succeed<AppsCatalog>({ apps: [], problem: problemOf(error) }),
    }),
  );

  const rights = access.all.pipe(
    Effect.tapError((cause) =>
      Effect.logWarning("Could not read which bots use which app.", { cause }),
    ),
    Effect.mapError(() => new AppsError({ message: "Could not read which bots use your apps." })),
  );

  const accounts = composio.accounts.pipe(
    Effect.map(({ accounts: list, stale }) => ({
      list,
      problem: stale ? ("unavailable" as const) : undefined,
    })),
    Effect.catchTags({
      ComposioError: (error) =>
        // With a key Composio no longer accepts, what it had stays there to see, all paused.
        (error.reason === "rejected-key" ? composio.lastKnown : Effect.fail(error)).pipe(
          Effect.map((last) => last.accounts),
          Effect.orElseSucceed((): ReadonlyArray<ComposioClient.ComposioAccount> => []),
          Effect.map((list) => ({ list, problem: problemOf(error) })),
        ),
    }),
    Effect.flatMap(({ list, problem }) =>
      Effect.gen(function* () {
        const shown = list.flatMap((account) => {
          const status = STATUS[account.status];
          if (status === null) return [];
          const { id, app, label, createdAt, lostAt } = account;
          return [
            {
              id,
              app,
              status,
              label,
              connectedAt: createdAt,
              ...(lostAt === undefined ? {} : { lostAt: iso(lostAt) }),
            },
          ];
        });
        const all = shown.length === 0 ? [] : yield* rights;
        const pause = yield* composio.pause;
        return {
          accounts: shown.map((account) => ({ ...account, bots: botsOf(all, account.id) })),
          ...(problem === undefined ? {} : { problem }),
          ...(pause === null ? {} : { pausedAt: iso(pause.at) }),
        } satisfies AppAccounts;
      }),
    ),
  );

  const actions = (app: string) =>
    composio.tools(app).pipe(
      Effect.map((tools): AppActions => {
        const action = ({ name, title }: ComposioClient.ComposioTool) => ({ name, title });
        return {
          read: tools.filter((tool) => BotAppAccess.allows("read", tool.kind)).map(action),
          write: tools
            .filter(
              (tool) =>
                BotAppAccess.allows("write", tool.kind) && !BotAppAccess.allows("read", tool.kind),
            )
            .map(action),
        };
      }),
      Effect.catchTags({
        ComposioError: (error) =>
          Effect.succeed<AppActions>({ read: [], write: [], problem: problemOf(error) }),
      }),
    );

  const refuse = (reason: AppAccessError["reason"]) => new AppAccessError({ reason });
  const storage = () => refuse("storage");

  /** Only an account of this environment: another project's says nothing of who may use it. */
  const checkAccount = Effect.fn("AtelierApps.checkAccount")(function* (accountId: string) {
    const isIt = (account: ComposioClient.ComposioAccount) =>
      account.id === accountId && isShown(account);
    const known = yield* composio.lastKnown.pipe(
      Effect.map((last) => last.accounts.some(isIt)),
      Effect.orElseSucceed(() => false),
    );
    if (known) return;
    const now = yield* composio.accounts.pipe(Effect.mapError(() => refuse("unavailable")));
    if (now.accounts.some(isIt)) return;
    return yield* refuse(now.stale ? "unavailable" : "unknown-account");
  });

  // Giving may wait on Composio, taking away never does: the last choice made for a bot on an
  // account wins, and one that comes late changes nothing.
  let choices = 0;
  const written = new Map<string, number>();
  const setAccess = Effect.fn("AtelierApps.setAccess")(function* (input: AppSetAccessInput) {
    const { accountId, botId } = input;
    const choice = ++choices;
    let createdAt: string | undefined;
    /** The most the bot has on the account, or on those that took its place. */
    const held = Effect.fnUntraced(function* (line: ReadonlyArray<string>) {
      const all = yield* access.of(botId);
      const levels = line.flatMap((id) => all.get(id) ?? []);
      return levels.includes("write") ? "write" : levels[0];
    });
    if (input.access !== "none") {
      const bot = yield* bots.get(botId).pipe(
        Effect.catchTags({
          BotNotFoundError: () => Effect.fail(refuse("unknown-bot")),
          BotFileInvalidError: () => Effect.fail(refuse("unknown-bot")),
          BotStorageError: () => Effect.fail(storage()),
        }),
      );
      if (bot.settingsNotice !== undefined) return yield* refuse("unknown-bot");
      createdAt = bot.createdAt;
      const line = yield* composio.successors(accountId);
      const current = yield* held(line).pipe(Effect.mapError(storage));
      if (current === undefined || !BotAppAccess.allows(current, input.access)) {
        const { appsEnabled } = yield* settings.getSettings.pipe(Effect.mapError(storage));
        if (!appsEnabled) return yield* refuse("off");
      }
      if (current === undefined) yield* checkAccount(accountId);
    }
    return yield* access.exclusive(
      Effect.gen(function* () {
        const line = yield* composio.successors(accountId);
        const last = line.at(-1) ?? accountId;
        const key = `${botId} ${last}`;
        if ((written.get(key) ?? 0) < choice) {
          if (input.access !== "none" && line.length > 1) {
            const current = yield* held(line);
            if (current === undefined || !BotAppAccess.allows(current, input.access)) {
              return yield* refuse("unknown-account");
            }
          }
          // The rights may still be on their way from one to the next.
          const rights = line.length === 1 ? undefined : yield* access.of(botId);
          for (const id of line) {
            if (rights === undefined || input.access === "none" || rights.has(id)) {
              yield* access.set(botId, id, input.access, createdAt);
            }
          }
          written.set(key, choice);
        }
        return botsOf(yield* access.all, last);
      }).pipe(
        Effect.catchTags({
          BotAppAccessError: (error) =>
            Effect.fail(error.botGone === true ? refuse("unknown-bot") : storage()),
        }),
        Effect.uninterruptible,
      ),
    );
  });

  return AtelierApps.of({ catalog, accounts, actions, setAccess });
});

export const layer = Layer.effect(AtelierApps, make);
