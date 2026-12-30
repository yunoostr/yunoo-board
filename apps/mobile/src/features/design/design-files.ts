import type { DesignTarget, EnvironmentId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { runtime } from "../../lib/runtime";
import { uuidv4 } from "../../lib/uuid";
import { MobileDatabase } from "../../persistence/mobile-database";
import { refreshAssetUrl } from "../../state/assets";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentSession } from "../../state/session";

const KIND = "design-file";

async function download(url: string): Promise<string> {
  const { File, Paths } = await import("expo-file-system");
  const file = new File(Paths.cache, `design-file-${uuidv4()}`);
  try {
    await File.downloadFileAsync(url, file);
    return await file.base64();
  } finally {
    if (file.exists) file.delete();
  }
}

/**
 * An image or a font of a design, in base64: the one this device kept, else the server's. A file never
 * changes, its name is its content's. Null while the server cannot be reached.
 */
export async function readDesignFile(
  environmentId: EnvironmentId,
  target: DesignTarget,
  asset: string,
): Promise<string | null> {
  const kept = await runtime.runPromise(
    MobileDatabase.pipe(
      Effect.flatMap((database) => database.loadCache(environmentId, KIND, asset)),
      Effect.catch(() => Effect.succeedNone),
    ),
  );
  if (Option.isSome(kept)) return kept.value;
  const resource = { _tag: "design-asset", target, asset } as const;
  const url = await refreshAssetUrl(environmentId, resource);
  if (url === null) return null;
  const base64 = await download(url);
  // The machine may have been removed meanwhile, or its access ended, and all it left here erased.
  const connection = environmentSession.preparedConnectionValueAtom(environmentId);
  if (appAtomRegistry.get(connection)._tag === "Some") {
    await runtime.runPromise(
      MobileDatabase.pipe(
        Effect.flatMap((database) => database.saveCache(environmentId, KIND, asset, 1, base64)),
        Effect.catch(() => Effect.logWarning("A design file could not be kept")),
      ),
    );
  }
  return base64;
}
