import { AppsError, type AppAccounts, type AppsCatalog, type AppsProblem } from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Bots from "../bots/Bots.ts";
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
  }
>()("yunoo/composio/AtelierApps") {}

const problemOf = (error: ComposioClient.ComposioError): AppsProblem => {
  switch (error.reason) {
    case "no-key":
    case "rejected-key":
    case "missing-permission":
    case "limit":
      return error.reason;
    default:
      return "unavailable";
  }
};

/** On one line, cut between two words. */
const shortDescription = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= DESCRIPTION_LENGTH) return line;
  const cut = line.slice(0, DESCRIPTION_LENGTH);
  const space = cut.lastIndexOf(" ");
  return `${(space > DESCRIPTION_LENGTH / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "")}…`;
};

const STATUS = {
  connected: "connected",
  expired: "expired",
  revoked: "stopped",
  disabled: "stopped",
  // Not connected yet, or never was.
  connecting: null,
  failed: null,
} as const satisfies Record<ComposioClient.ComposioAccountStatus, string | null>;

const make = Effect.gen(function* () {
  const composio = yield* ComposioClient.ComposioClient;
  const access = yield* BotAppAccess.BotAppAccess;
  const bots = yield* Bots.Bots;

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
          ...(app.darkLogo ? { darkLogo: true as const } : {}),
        })),
    })),
    Effect.catchTags({
      ComposioError: (error) =>
        Effect.succeed<AppsCatalog>({ apps: [], problem: problemOf(error) }),
    }),
  );

  /** Every bot with the accounts it may use. */
  const rights = Effect.gen(function* () {
    const { bots: list } = yield* bots.list;
    return yield* Effect.forEach(
      list,
      (bot) => access.of(bot.id).pipe(Effect.map((accounts) => ({ botId: bot.id, accounts }))),
      { concurrency: 4 },
    );
  }).pipe(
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
      ComposioError: (error) => Effect.succeed({ list: [], problem: problemOf(error) }),
    }),
    Effect.flatMap(({ list, problem }) =>
      Effect.gen(function* () {
        const shown = list.flatMap((account) => {
          const status = STATUS[account.status];
          return status === null ? [] : [{ id: account.id, app: account.app, status }];
        });
        const byBot = shown.length === 0 ? [] : yield* rights;
        return {
          accounts: shown.map((account) => ({
            ...account,
            botIds: byBot.flatMap((bot) => (bot.accounts.has(account.id) ? [bot.botId] : [])),
          })),
          ...(problem === undefined ? {} : { problem }),
        } satisfies AppAccounts;
      }),
    ),
  );

  return AtelierApps.of({ catalog, accounts });
});

export const layer = Layer.effect(AtelierApps, make);
