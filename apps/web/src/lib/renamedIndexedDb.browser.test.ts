import { LEGACY_IDENTIFIER } from "@yunoo/shared/legacyBrand";
import { expect, it } from "vite-plus/test";

import { randomUUID } from "./utils";
import { copyRenamedDatabase } from "./renamedIndexedDb";

function open(name: string, stores: ReadonlyArray<string>) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      for (const store of stores) request.result.createObjectStore(store);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function read(db: IDBDatabase, store: string, key: string) {
  return new Promise<string | undefined>((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

it("copies the records of the database named before the rename and keeps it", async () => {
  const suffix = `:renamed-${randomUUID()}`;
  const legacy = await open(`${LEGACY_IDENTIFIER}${suffix}`, ["catalog", "dropped"]);
  await new Promise<void>((resolve, reject) => {
    const transaction = legacy.transaction(["catalog", "dropped"], "readwrite");
    transaction.objectStore("catalog").put("saved connections", "document");
    transaction.objectStore("dropped").put("no longer used", "document");
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  legacy.close();

  const target = await open(`yunoo${suffix}`, ["catalog"]);
  await copyRenamedDatabase(target);
  expect(await read(target, "catalog", "document")).toBe("saved connections");
  target.close();

  const kept = await open(`${LEGACY_IDENTIFIER}${suffix}`, []);
  expect(await read(kept, "catalog", "document")).toBe("saved connections");
  kept.close();
});

it("does nothing when this browser never had the old database", async () => {
  const name = `yunoo:never-renamed-${randomUUID()}`;
  const target = await open(name, ["catalog"]);
  await copyRenamedDatabase(target);
  expect(await read(target, "catalog", "document")).toBeUndefined();
  target.close();
  const databases = await indexedDB.databases();
  expect(databases.map((database) => database.name)).not.toContain(
    name.replace(/^yunoo/, LEGACY_IDENTIFIER),
  );
});
