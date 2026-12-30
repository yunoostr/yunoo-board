import { expect, it } from "@effect/vitest";
import { EnvironmentId, SpaceId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { vi } from "vite-plus/test";

vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-sqlite", () => ({}));

import * as MobileDatabase from "./mobile-database";
import * as MobilePreferences from "./mobile-preferences";
import * as MobileSecureStorage from "./mobile-secure-storage";

/** One launch of the app over `disk`, what the phone keeps between launches. */
const launch = (disk: { json: string | null }) =>
  MobilePreferences.layer.pipe(
    Layer.provide([
      Layer.mock(MobileDatabase.MobileDatabase)({
        loadPreferencesJson: Effect.sync(() =>
          disk.json === null ? Option.none() : Option.some({ payload: disk.json, updatedAt: 1 }),
        ),
        savePreferencesJson: (payload) =>
          Effect.sync(() => {
            disk.json = payload;
          }),
      }),
      Layer.mock(MobileSecureStorage.MobileSecureStorage)({
        getItem: () => Effect.succeed(null),
        removeItem: () => Effect.void,
      }),
    ]),
  );

it.effect("keeps which thread groups the user opened or folded between two launches", () =>
  Effect.gen(function* () {
    const disk: { json: string | null } = { json: null };
    yield* Effect.gen(function* () {
      const store = yield* MobilePreferences.MobilePreferencesStore;
      yield* store.savePatch({ botThreadGroupsOpen: { "atelier:basile:pay": false } });
      yield* store.update((current) => ({
        botThreadGroupsOpen: { ...current.botThreadGroupsOpen, "atelier:basile:site": true },
      }));
    }).pipe(Effect.provide(launch(disk)));
    const read = Effect.gen(function* () {
      const store = yield* MobilePreferences.MobilePreferencesStore;
      return (yield* store.load).botThreadGroupsOpen;
    });
    expect(yield* read.pipe(Effect.provide(launch(disk)))).toEqual({
      "atelier:basile:pay": false,
      "atelier:basile:site": true,
    });
    const damaged = { json: JSON.stringify({ botThreadGroupsOpen: { a: true, b: "open" } }) };
    expect(yield* read.pipe(Effect.provide(launch(damaged)))).toEqual({ a: true });
  }),
);

it.effect("keeps the folded sections of the automations between two launches", () =>
  Effect.gen(function* () {
    const disk: { json: string | null } = { json: null };
    yield* Effect.gen(function* () {
      const store = yield* MobilePreferences.MobilePreferencesStore;
      yield* store.savePatch({ automationSectionsCollapsed: ["atelier\nnone"] });
    }).pipe(Effect.provide(launch(disk)));
    const read = Effect.gen(function* () {
      const store = yield* MobilePreferences.MobilePreferencesStore;
      return (yield* store.load).automationSectionsCollapsed;
    });
    expect(yield* read.pipe(Effect.provide(launch(disk)))).toEqual(["atelier\nnone"]);
  }),
);

it.effect("knows which threads waited for bots between two launches", () =>
  Effect.gen(function* () {
    const disk: { json: string | null } = { json: null };
    yield* Effect.gen(function* () {
      const store = yield* MobilePreferences.MobilePreferencesStore;
      yield* store.savePatch({ threadsWaitingOnBots: ["atelier:planning"] });
    }).pipe(Effect.provide(launch(disk)));
    const read = Effect.gen(function* () {
      const store = yield* MobilePreferences.MobilePreferencesStore;
      return (yield* store.load).threadsWaitingOnBots;
    });
    expect(yield* read.pipe(Effect.provide(launch(disk)))).toEqual(["atelier:planning"]);
  }),
);

it.effect("remembers that the note on the new design was read", () =>
  Effect.gen(function* () {
    const disk: { json: string | null } = { json: null };
    const read = Effect.gen(function* () {
      const store = yield* MobilePreferences.MobilePreferencesStore;
      return (yield* store.load).newDesignNoticeSeen;
    });
    expect(yield* read.pipe(Effect.provide(launch(disk)))).toBeUndefined();
    yield* Effect.gen(function* () {
      const store = yield* MobilePreferences.MobilePreferencesStore;
      yield* store.savePatch({ newDesignNoticeSeen: true });
    }).pipe(Effect.provide(launch(disk)));
    expect(yield* read.pipe(Effect.provide(launch(disk)))).toBe(true);
  }),
);

it.effect("keeps the new design's switch between two launches, unset until it is touched", () =>
  Effect.gen(function* () {
    const disk: { json: string | null } = { json: null };
    const read = Effect.gen(function* () {
      const store = yield* MobilePreferences.MobilePreferencesStore;
      return (yield* store.load).newDesignEnabled;
    });
    expect(yield* read.pipe(Effect.provide(launch(disk)))).toBeUndefined();
    yield* Effect.gen(function* () {
      const store = yield* MobilePreferences.MobilePreferencesStore;
      yield* store.savePatch({ newDesignEnabled: false });
    }).pipe(Effect.provide(launch(disk)));
    expect(yield* read.pipe(Effect.provide(launch(disk)))).toBe(false);
    const damaged = { json: JSON.stringify({ newDesignEnabled: "yes" }) };
    expect(yield* read.pipe(Effect.provide(launch(damaged)))).toBeUndefined();
  }),
);

it.effect("keeps the open space between two launches, and that all of them were chosen", () =>
  Effect.gen(function* () {
    const disk: { json: string | null } = { json: null };
    const environmentId = EnvironmentId.make("atelier");
    const openSpace = { environmentId, spaceId: SpaceId.make("pottery") };
    const read = Effect.gen(function* () {
      const store = yield* MobilePreferences.MobilePreferencesStore;
      return yield* store.load;
    });
    const save = (patch: Partial<MobilePreferences.Preferences>) =>
      Effect.gen(function* () {
        const store = yield* MobilePreferences.MobilePreferencesStore;
        return yield* store.savePatch(patch);
      }).pipe(Effect.provide(launch(disk)));
    const knownSpaces = { [environmentId]: { spaces: [], bots: [] } };
    yield* save({ openSpace, knownSpaces });
    expect(yield* read.pipe(Effect.provide(launch(disk)))).toEqual({ openSpace, knownSpaces });
    // Said, not left out: what was read at launch would come back under it.
    expect((yield* save({ openSpace: null })).openSpace).toBeNull();
    const damaged = { json: JSON.stringify({ openSpace: "pottery", knownSpaces: [1] }) };
    expect(yield* read.pipe(Effect.provide(launch(damaged)))).toEqual({});
  }),
);
