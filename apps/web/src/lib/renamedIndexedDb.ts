import { LEGACY_IDENTIFIER } from "@yunoo/shared/legacyBrand";

const request = <T>(operation: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });

const done = (transaction: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });

/** The database named before the rename, or null when this browser never had it. */
function openLegacy(name: string) {
  return new Promise<IDBDatabase | null>((resolve) => {
    const opening = indexedDB.open(name);
    // Opening a missing database would create it; the aborted upgrade leaves nothing behind.
    opening.onupgradeneeded = () => opening.transaction?.abort();
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => resolve(null);
  });
}

/**
 * Copies the records of the database `target` replaced at the rename to yunoo into the stores
 * they share. Call it once, right after `target` was created. The old database is kept.
 */
export async function copyRenamedDatabase(target: IDBDatabase): Promise<void> {
  const legacy = await openLegacy(target.name.replace(/^yunoo/, LEGACY_IDENTIFIER));
  if (legacy === null) return;
  try {
    const stores = Array.from(legacy.objectStoreNames).filter((name) =>
      target.objectStoreNames.contains(name),
    );
    if (stores.length === 0) return;
    const read = legacy.transaction(stores, "readonly");
    const records = await Promise.all(
      stores.map(async (name) => {
        const store = read.objectStore(name);
        const [keys, values] = await Promise.all([
          request(store.getAllKeys()),
          request(store.getAll()),
        ]);
        return { name, keys, values };
      }),
    );
    const write = target.transaction(stores, "readwrite");
    for (const { name, keys, values } of records) {
      const store = write.objectStore(name);
      values.forEach((value, index) =>
        store.keyPath === null ? store.put(value, keys[index]) : store.put(value),
      );
    }
    await done(write);
  } finally {
    legacy.close();
  }
}
