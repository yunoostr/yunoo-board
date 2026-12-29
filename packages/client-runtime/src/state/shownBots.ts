import {
  Bot,
  type BotLayout,
  BotLayout as BotLayoutSchema,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom } from "effect/reactivity";

import { emptyWhileAccessEnded } from "../connection/endedAccess.ts";
import type { SupervisorConnectionState } from "../connection/model.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { isAuthorizationFailure } from "../rpc/client.ts";
import { persistQuery, type QueryPersistence } from "./queryPersistence.ts";
import { environmentConnectionAtom, queryPersistenceKey } from "./runtime.ts";

/**
 * What a list shows of a bot, and all this device keeps of one. Its settings (model, permissions,
 * skills) are left out, so a kept bot can never stand in for the server's own `Bot`.
 */
const ShownBot = Schema.Struct({
  id: Bot.fields.id,
  name: Bot.fields.name,
  role: Bot.fields.role,
  picture: Bot.fields.picture,
  projects: Bot.fields.projects,
  mainThreadId: Bot.fields.mainThreadId,
  // Names the revision of the picture.
  updatedAt: Bot.fields.updatedAt,
});
export type ShownBot = typeof ShownBot.Type;

// Null is written over a row when the access is gone: the store has no removal of one row.
const keptList = persistQuery(Schema.NullOr(Schema.Array(ShownBot)));
const keptLayout = persistQuery(Schema.NullOr(BotLayoutSchema));
const LIST_KEY = queryPersistenceKey("environment-data:bots:list", {});
const LAYOUT_KEY = queryPersistenceKey("environment-data:bots:layout", {});

/** Saves each value of a subscription on the device. */
const keepLast =
  <A>(persistence: QueryPersistence<A>, key: string) =>
  <V extends A, E, R>(stream: Stream.Stream<V, E, R>) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const { target } = yield* EnvironmentSupervisor.EnvironmentSupervisor;
        // Readers must not wait on the disk, and only the newest value matters. The save ends with
        // the subscription, so the rows of a removed environment stay cleared.
        const newest = yield* Queue.sliding<A>(1);
        yield* Queue.take(newest).pipe(
          Effect.flatMap((value) => persistence.save(target.environmentId, key, value)),
          Effect.forever,
          Effect.forkScoped,
        );
        return stream.pipe(Stream.tap((value) => Queue.offer(newest, value)));
      }),
    );

export const keepBotList = keepLast(keptList, LIST_KEY);
export const keepBotLayout = keepLast(keptLayout, LAYOUT_KEY);

/** What a list of bots can show for one environment right now. */
export interface ShownBots {
  /** Null while there is nothing to show; empty only once the server said it has no bot. */
  readonly bots: ReadonlyArray<ShownBot> | null;
  /** The owner's order; null when the server could not give one. */
  readonly layout: BotLayout | null;
  /** The bots are the ones this device kept: the server has not sent its own yet. */
  readonly kept: boolean;
  /** Both come from the server over an open connection, so a gesture starts from the truth. */
  readonly live: boolean;
  /** The server answered, or refused, without a list: waiting longer brings nothing. */
  readonly failed: boolean;
}

const NOTHING: ShownBots = { bots: null, layout: null, kept: false, live: false, failed: false };
const FAILED: ShownBots = { ...NOTHING, failed: true };

const accessRefused = (state: SupervisorConnectionState | undefined) =>
  state?.phase === "blocked" &&
  (state.lastFailure?.reason === "authentication" || state.lastFailure?.reason === "permission");

// The connection can be blocked with another address's error, which hides that access ended.
const accessEnded = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    Stream.concat(Stream.succeed(false), Stream.never).pipe(
      emptyWhileAccessEnded(environmentId, true),
    ),
    { initialValue: false },
  ),
);

type Target = { readonly environmentId: EnvironmentId; readonly input: Record<string, never> };

/**
 * The bots of an environment as last known: the ones kept on this device until the server sends
 * its own, then the server's. The bots wait for their order, so they never move once shown.
 */
export function createShownBotsAtomFamily<R, E, E1, E2>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  subscriptions: {
    readonly list: (target: Target) => Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<Bot>, E1>>;
    readonly layout: (target: Target) => Atom.Atom<AsyncResult.AsyncResult<BotLayout, E2>>;
  },
  /** The app's own sign-in, which no connection reports: a socket refused without one just fails. */
  signedOut: (environmentId: EnvironmentId) => Atom.Atom<boolean>,
) {
  const phase = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const state = AsyncResult.getOrElse(
        get(environmentConnectionAtom(runtime, environmentId)),
        () => null,
      )?.[0];
      return accessRefused(state) ? "refused" : state?.phase === "connected" ? "open" : "closed";
    }),
  );
  // The device is signed out or refused, or only its reading of bots is.
  const refused = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      if (get(signedOut(environmentId)) || get(phase(environmentId)) === "refused") return true;
      if (AsyncResult.getOrElse(get(accessEnded(environmentId)), () => false)) return true;
      const list = get(subscriptions.list({ environmentId, input: {} }));
      return AsyncResult.isFailure(list) && isAuthorizationFailure(list.cause);
    }),
  );
  const kept = Atom.family((environmentId: EnvironmentId) =>
    runtime.atom((get) =>
      get(refused(environmentId))
        ? Effect.all([
            keptList.save(environmentId, LIST_KEY, null),
            keptLayout.save(environmentId, LAYOUT_KEY, null),
          ]).pipe(Effect.as({ bots: null, layout: null }))
        : Effect.all(
            {
              bots: keptList.load(environmentId, LIST_KEY).pipe(Effect.map(Option.getOrNull)),
              layout: keptLayout.load(environmentId, LAYOUT_KEY).pipe(Effect.map(Option.getOrNull)),
            },
            { concurrency: "unbounded" },
          ),
    ),
  );
  return Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): ShownBots => {
      const known = AsyncResult.getOrElse(get(kept(environmentId)), () => null);
      if (get(refused(environmentId))) return FAILED;
      const list = get(subscriptions.list({ environmentId, input: {} }));
      const layout = get(subscriptions.layout({ environmentId, input: {} }));
      const listed = AsyncResult.getOrElse(list, () => null);
      if (listed === null && AsyncResult.isFailure(list)) return FAILED;
      // An empty list kept from before says nothing sure: a bot may have been made elsewhere.
      const bots = listed ?? (known?.bots?.length ? known.bots : null);
      const ordered = AsyncResult.getOrElse(layout, () => null);
      const order = ordered ?? known?.layout ?? null;
      if (bots === null) return NOTHING;
      if (order === null && bots.length > 0 && AsyncResult.isInitial(layout)) return NOTHING;
      return {
        bots,
        layout: order,
        kept: listed === null,
        live: get(phase(environmentId)) === "open" && listed !== null && ordered !== null,
        failed: false,
      };
    }).pipe(
      Atom.withEquality<ShownBots>(
        (a, b) =>
          a.bots === b.bots &&
          a.layout === b.layout &&
          a.kept === b.kept &&
          a.live === b.live &&
          a.failed === b.failed,
      ),
      Atom.withLabel(`environment-shown-bots:${environmentId}`),
    ),
  );
}
