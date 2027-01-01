import {
  type ComponentType,
  createElement,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useSyncExternalStore,
} from "react";

import { reportChunkFailure } from "./chunkFailure";
import { preloadChunk, trackRequiredChunkLoad } from "./chunkReloadGuard";
import { preloadWhenIdle } from "./idlePreload";

/** Code the first screen leaves out, and whether it is in memory yet. */
export interface Chunk<Module> {
  readonly current: () => Module | null;
  /** For a use that is waiting: a failure may reload the page once to get a fresh build. */
  readonly load: () => Promise<Module>;
  /** For a use that may come, on hover or focus: a failure stays silent. */
  readonly preload: () => void;
  readonly subscribe: (onLoad: () => void) => () => void;
}

/** Declares a chunk, which then loads by itself once the app is idle. */
export function defineChunk<Module extends object>(
  importChunk: () => Promise<Module | undefined>,
): Chunk<Module> {
  let loaded: Module | null = null;
  const listeners = new Set<() => void>();
  const fetchChunk = () =>
    importChunk().then((module) => {
      // An import whose failure is about to reload the page resolves to nothing.
      if (module === undefined) throw new Error("The app is reloading to get this code.");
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
    preload: () => {
      if (loaded === null) preloadChunk(fetchChunk);
    },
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

/**
 * The chunk's module once it is in memory, fetched as soon as it is `wanted`. What it draws then
 * appears whole: nothing stands in for it, so nothing moves when it arrives. A failed load shows a
 * message; `onFailure` takes back what asked for the chunk. For a window, see `PendingWindow`.
 */
export function useChunk<Module>(
  chunk: Chunk<Module>,
  wanted: boolean,
  onFailure?: () => void,
): Module | null {
  const module = useLoadedChunk(chunk);
  const missing = wanted && module === null;
  const fail = useEffectEvent(() => onFailure?.());
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- fetches the code from the server while something on screen waits for it
  useEffect(() => {
    if (!missing) return;
    let waiting = true;
    chunk.load().catch(() => {
      if (!waiting) return;
      fail();
      reportChunkFailure();
    });
    return () => {
      waiting = false;
    };
  }, [chunk, missing]);
  return module;
}

/**
 * A component from a chunk, with the same props. It draws nothing until its code is in memory, then
 * its first render is complete.
 */
export function chunkComponent<Module, Props extends object>(
  chunk: Chunk<Module>,
  pick: (module: Module) => ComponentType<Props>,
  onFailure?: (props: Props) => void,
): (props: Props) => ReactNode {
  return function ChunkComponent(props) {
    const module = useChunk(chunk, true, () => onFailure?.(props));
    return module === null ? null : createElement(pick(module), props);
  };
}
