import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
}));

vi.mock("expo-secure-store", () => ({
  deleteItemAsync: vi.fn(),
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
}));

import {
  ConnectionCatalogDocument,
  removeConnectionFromCatalog,
} from "@yunoo/client-runtime/platform";
import { EnvironmentId } from "@yunoo/contracts";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { CONNECTION_CATALOG_KEY, make, UNREAD_CONNECTIONS_KEY } from "./catalog-store";
import * as MobileSecureStorage from "../persistence/mobile-secure-storage";

function makeStorage(initial: Readonly<Record<string, string>>) {
  const values = new Map(Object.entries(initial));
  const deleted: Array<string> = [];
  const storage = MobileSecureStorage.MobileSecureStorage.of({
    getItem: (key) => Effect.sync(() => values.get(key) ?? null),
    setItem: (key, value) =>
      Effect.sync(() => {
        values.set(key, value);
      }),
    removeItem: (key) =>
      Effect.sync(() => {
        deleted.push(key);
        values.delete(key);
      }),
  });
  return { deleted, storage, values };
}

const isCatalog = Schema.is(ConnectionCatalogDocument);

describe("mobile connection catalog storage", () => {
  it.effect("discards a corrupt catalog and starts empty", () =>
    Effect.gen(function* () {
      const memory = makeStorage({ [CONNECTION_CATALOG_KEY]: "{not-json" });
      const catalog = yield* make().pipe(
        Effect.provideService(MobileSecureStorage.MobileSecureStorage, memory.storage),
      );

      expect((yield* catalog.read).targets).toHaveLength(0);
      expect(memory.deleted).toEqual([CONNECTION_CATALOG_KEY]);

      yield* catalog.update((document) => document);
      expect(memory.values.has(CONNECTION_CATALOG_KEY)).toBe(true);
    }),
  );

  // Written by another version of the app: `network` holds a value this one does not know.
  const machine = (id: string, network = "tailscale") => ({
    target: {
      _tag: "BearerConnectionTarget",
      environmentId: `environment-${id}`,
      label: id,
      connectionId: `bearer:${id}`,
    },
    profile: {
      _tag: "BearerConnectionProfile",
      connectionId: `bearer:${id}`,
      environmentId: `environment-${id}`,
      label: id,
      httpBaseUrl: `https://${id}.example.test`,
      wsBaseUrl: `wss://${id}.example.test`,
      network,
    },
    credential: {
      connectionId: `bearer:${id}`,
      credential: { _tag: "BearerConnectionCredential", token: `token-${id}` },
    },
  });
  const stored = (...machines: ReadonlyArray<ReturnType<typeof machine>>) =>
    JSON.stringify({
      schemaVersion: 1,
      targets: machines.map((value) => value.target),
      profiles: machines.map((value) => value.profile),
      credentials: machines.map((value) => value.credential),
      pinnedEnvironmentIds: ["environment-home"],
    });
  const open = (memory: ReturnType<typeof makeStorage>) =>
    make().pipe(Effect.provideService(MobileSecureStorage.MobileSecureStorage, memory.storage));
  const tokens = (catalog: ConnectionCatalogDocument) =>
    catalog.credentials.map((value) => value.credential.token);

  it.effect("keeps every other machine when one cannot be read, and gives it back later", () =>
    Effect.gen(function* () {
      const memory = makeStorage({
        [CONNECTION_CATALOG_KEY]: stored(machine("home"), machine("office", "wireguard")),
      });
      const catalog = yield* open(memory);
      const read = yield* catalog.read;
      expect(tokens(read)).toEqual(["token-home"]);
      expect(read.pinnedEnvironmentIds).toEqual(["environment-home"]);

      yield* catalog.update((document) => ({ ...document, pinnedEnvironmentIds: [] }));
      expect(memory.values.get(UNREAD_CONNECTIONS_KEY)).toContain("token-office");

      // The version that wrote the machine runs again: here, its value becomes readable.
      memory.values.set(
        UNREAD_CONNECTIONS_KEY,
        memory.values.get(UNREAD_CONNECTIONS_KEY)!.replace("wireguard", "tailscale"),
      );
      const later = yield* (yield* open(memory)).read;
      expect(tokens(later)).toEqual(["token-home", "token-office"]);
      expect(later.targets).toHaveLength(2);
      expect(later.profiles).toHaveLength(2);
      expect(memory.values.has(UNREAD_CONNECTIONS_KEY)).toBe(false);
      expect(tokens(yield* (yield* open(memory)).read)).toEqual(["token-home", "token-office"]);
    }),
  );

  it.effect("loses no machine when the app stops between any two writes", () =>
    Effect.gen(function* () {
      for (let allowed = 0; allowed < 4; allowed++) {
        const memory = makeStorage({
          [CONNECTION_CATALOG_KEY]: stored(machine("home"), machine("office", "wireguard")),
          [UNREAD_CONNECTIONS_KEY]: stored(machine("lab"), machine("attic", "wireguard")),
        });
        let writes = 0;
        const stopped = new MobileSecureStorage.MobileSecureStorageError({
          operation: "write",
          key: "any",
          cause: "stopped",
        });
        const storage = MobileSecureStorage.MobileSecureStorage.of({
          ...memory.storage,
          setItem: (key, value) =>
            writes++ < allowed ? memory.storage.setItem(key, value) : Effect.fail(stopped),
        });
        const catalog = yield* make().pipe(
          Effect.provideService(MobileSecureStorage.MobileSecureStorage, storage),
        );
        expect(tokens(yield* catalog.read)).toEqual(["token-home", "token-lab"]);
        const change = catalog.update((document) => document);
        if (allowed < 3) expect(Exit.isFailure(yield* Effect.exit(change))).toBe(true);
        const kept = [...memory.values.values()].join();
        for (const id of ["home", "office", "lab", "attic"]) {
          expect(kept, `${id} after ${allowed} writes`).toContain(`token-${id}`);
        }
        const again = yield* (yield* open(memory)).read;
        const setAside = memory.values.get(UNREAD_CONNECTIONS_KEY)!;
        expect(setAside.split("token-attic")).toHaveLength(2);
        expect(tokens(again)).toEqual(["token-home", "token-lab"]);
      }
    }),
  );

  it.effect("does not bring back a machine removed since", () =>
    Effect.gen(function* () {
      const spare = machine("spare", "wireguard");
      const second = {
        ...spare,
        target: { ...spare.target, environmentId: "environment-home" },
        profile: { ...spare.profile, environmentId: "environment-home" },
      };
      const memory = makeStorage({
        [CONNECTION_CATALOG_KEY]: stored(machine("home"), second),
      });
      const catalog = yield* open(memory);
      yield* catalog.read;
      expect(memory.values.get(UNREAD_CONNECTIONS_KEY)).toContain("token-spare");
      yield* catalog.update((document) =>
        removeConnectionFromCatalog(document, EnvironmentId.make("environment-home")),
      );
      expect(memory.values.has(UNREAD_CONNECTIONS_KEY)).toBe(false);
      expect(isCatalog(yield* catalog.read)).toBe(true);
    }),
  );
});
