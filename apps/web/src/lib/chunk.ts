import { useSyncExternalStore } from "react";

import { trackRequiredChunkLoad } from "./chunkReloadGuard";
import { preloadWhenIdle } from "./idlePreload";

/** Code the first screen leaves out, and whether it is in memory yet. */
interface Chunk<Module> {
  readonly current: () => Module | null;
  /** For a use that is waiting: a failure may reload the page once to get a fresh build. */
  readonly load: () => Promise<Module>;
  readonly subscribe: (onLoad: () => void) => () => void;
}

/** Declares a chunk, which then loads by itself once the app is idle. */
export function defineChunk<Module extends object>(
  importChunk: () => Promise<Module>,
): Chunk<Module> {
  let loaded: Module | null = null;
  const listeners = new Set<() => void>();
  const fetchChunk = () =>
    importChunk().then((module) => {
      if (loaded === null) {
        loaded = module;
        for (const listener of listeners) listener();
      }
      return module;
    });
  preloadWhenIdle(fetchChunk);
  return {
    current: () => loaded,
    load: () => trackRequiredChunkLoad(fetchChunk),
    subscribe: (onLoad) => {
      listeners.add(onLoad);
      return () => {
        listeners.delete(onLoad);
      };
    },
  };
}

/** The chunk's module once it is in memory. It does not fetch it. */
export function useLoadedChunk<Module>(chunk: Chunk<Module>): Module | null {
  return useSyncExternalStore(chunk.subscribe, chunk.current);
}
