import { Persistence } from "@yunoo/client-runtime/platform";
import { EnvironmentQueryStore } from "@yunoo/client-runtime/state/query-persistence";
import { EnvironmentId } from "@yunoo/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import { vi } from "vite-plus/test";

import { projectFaviconCache } from "../assets/projectFaviconCache";
import * as ConnectionStorage from "./storage";

describe("IndexedDB query cache", () => {
  it.effect("round trips per environment and clears with the environment", () =>
    Effect.gen(function* () {
      const store = (yield* EnvironmentQueryStore)!;
      const first = EnvironmentId.make("query-first");
      yield* store.save(first, "pr", "cached");
      expect(yield* store.load(first, "pr")).toEqual(Option.some("cached"));
      expect(yield* store.load(EnvironmentId.make("query-second"), "pr")).toEqual(Option.none());
      yield* (yield* Persistence.EnvironmentCacheStore).clear(first);
      expect(yield* store.load(first, "pr")).toEqual(Option.none());
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );

  it.effect("hands a kept list over once the kept photos can be drawn", () =>
    Effect.gen(function* () {
      const store = (yield* EnvironmentQueryStore)!;
      const environment = EnvironmentId.make("query-photos");
      yield* store.save(environment, "bots", "kept");
      const steps: Array<string> = [];
      const photos = Promise.withResolvers<void>();
      using hydrate = vi
        .spyOn(projectFaviconCache, "hydrate")
        .mockReturnValue(photos.promise.then(() => void steps.push("photos")));
      const list = yield* store.load(environment, "bots").pipe(
        Effect.tap(() => Effect.sync(() => steps.push("list"))),
        Effect.forkChild,
      );
      yield* Effect.promise(() => vi.waitFor(() => expect(hydrate).toHaveBeenCalled()));
      photos.resolve();
      expect(yield* Fiber.join(list)).toEqual(Option.some("kept"));
      expect(steps).toEqual(["photos", "list"]);
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );
});
