import { AppAccessError, type AppTroubles as Troubles } from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import * as ServerSettings from "../serverSettings.ts";
import { forkParked } from "../serverActivation.ts";
import { iso, STATUS } from "./AtelierApps.ts";
import * as BotAppAccess from "./BotAppAccess.ts";
import * as ComposioClient from "./ComposioClient.ts";

// A sign-in ends on its own, and Composio tells no one: with nobody at work, this finds it.
const LOOK_INTERVAL = "1 hour";
const NONE: Troubles = { lost: [], pause: null };

/** What stops bots from using the apps they were given, told once to every device. */
export class AppTroubles extends Context.Service<
  AppTroubles,
  {
    /** Now, then again each time it changes. Nothing while apps are off. */
    readonly all: Stream.Stream<Troubles>;
    /** Puts away, on every device, the message of the pause that began `at` that date. */
    readonly dismissPause: (at: string) => Effect.Effect<void, AppAccessError>;
  }
>()("yunoo/composio/AppTroubles") {}

const make = Effect.gen(function* () {
  const composio = yield* ComposioClient.ComposioClient;
  const access = yield* BotAppAccess.BotAppAccess;
  const settings = yield* ServerSettings.ServerSettingsService;

  const isOn = settings.getSettings.pipe(
    Effect.map((current) => current.appsEnabled),
    Effect.orElseSucceed(() => false),
  );

  const troublesNow = Effect.fn("AppTroubles.now")(
    function* ({ lost, pause }: ComposioClient.ComposioTroubles) {
      if ((lost.length === 0 && pause === null) || !(yield* isOn)) return NONE;
      const { accounts, apps } = yield* composio.lastKnown;
      const known = new Map(apps.map((app) => [app.slug, app]));
      const nameOf = (slug: string) => known.get(slug)?.name || slug;
      const shown = accounts.filter((account) => STATUS[account.status] !== null);
      // Without the rights, the trouble is still worth telling.
      const rights =
        lost.length === 0 ? [] : yield* access.all.pipe(Effect.orElseSucceed(() => []));
      return {
        lost: shown.flatMap((account) => {
          const status = STATUS[account.status];
          if (status === null || status === "connected" || account.lostAt === undefined) return [];
          return [
            {
              id: account.id,
              app: account.app,
              name: nameOf(account.app),
              status,
              seenAt: iso(account.lostAt),
              bots: rights
                .filter((right) => right.accountId === account.id)
                .map((right) => right.botId),
              ...(shown.some((each) => each.app === account.app && each !== account)
                ? { several: true as const }
                : {}),
              ...(known.get(account.app)?.connection === "own-app"
                ? { ownApp: true as const }
                : {}),
            },
          ];
        }),
        pause:
          pause === null
            ? null
            : {
                at: iso(pause.at),
                seen: pause.seen,
                apps: [
                  ...new Set(
                    shown
                      .filter((account) => account.status === "connected")
                      .map((account) => account.app),
                  ),
                ].map((slug) => ({ slug, name: nameOf(slug) })),
              },
      } satisfies Troubles;
    },
    Effect.orElseSucceed(() => NONE),
  );

  // Apps turned on or off, a right given or taken away, a call or a list that found something.
  const all = Stream.zipLatestWith(
    composio.troubles,
    Stream.merge(
      access.changes,
      Stream.map(settings.streamChanges, () => -1),
    ),
    (troubles) => troubles,
  ).pipe(
    Stream.mapEffect(troublesNow),
    Stream.changesWith((left, right) => JSON.stringify(left) === JSON.stringify(right)),
  );

  yield* forkParked(
    Effect.gen(function* () {
      if (!composio.connected() || !(yield* isOn)) return;
      if ((yield* composio.lastKnown).accounts.length > 0) yield* composio.accounts;
    }).pipe(Effect.ignore, Effect.repeat(Schedule.spaced(LOOK_INTERVAL)), Effect.asVoid),
  );

  return AppTroubles.of({
    all,
    dismissPause: Effect.fn("AppTroubles.dismissPause")(
      (at) => composio.dismissPause(Date.parse(at)),
      Effect.mapError(() => new AppAccessError({ reason: "storage" })),
    ),
  });
});

export const layer = Layer.effect(AppTroubles, make);
