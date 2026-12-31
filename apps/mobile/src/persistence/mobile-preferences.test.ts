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

it.effect("keeps everything else of a phone that had turned the new design off", () =>
  Effect.gen(function* () {
    const kept = {
      lightThemeId: "grove",
      themeMode: "light",
      baseFontSize: 17,
      androidNavigationStyle: "one-ui",
      threadListFilters: { environmentId: "atelier", projectKey: null },
      modelFavorites: [{ provider: "claudeAgent", model: "claude-opus" }],
      botGroupsCollapsed: ["atelier:site"],
      workspaceSelections: { threads: { environmentId: "atelier", threadId: "vase" } },
    };
    const read = Effect.gen(function* () {
      const store = yield* MobilePreferences.MobilePreferencesStore;
      return yield* store.load;
    });
    const before = yield* read.pipe(Effect.provide(launch({ json: JSON.stringify(kept) })));
    expect(Object.keys(before).sort()).toEqual(Object.keys(kept).sort());
    for (const old of [
      { newDesignEnabled: false, newDesignNoticeSeen: true },
      { newDesignEnabled: "yes", newDesignNoticeSeen: null },
    ]) {
      const disk = { json: JSON.stringify({ ...kept, ...old }) };
      expect(yield* read.pipe(Effect.provide(launch(disk)))).toEqual(before);
      yield* Effect.gen(function* () {
        const store = yield* MobilePreferences.MobilePreferencesStore;
        yield* store.savePatch({ baseFontSize: 18 });
      }).pipe(Effect.provide(launch(disk)));
      expect(yield* read.pipe(Effect.provide(launch(disk)))).toEqual({
        ...before,
        baseFontSize: 18,
      });
    }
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
