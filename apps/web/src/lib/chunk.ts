import {
  type ComponentType,
  createElement,
  type ReactNode,
  useEffect,
  useSyncExternalStore,
} from "react";

import { preloadChunk, trackRequiredChunkLoad } from "./chunkReloadGuard";
import { preloadWhenIdle } from "./idlePreload";

/** Code the first screen leaves out, and whether it is in memory yet. */
export interface Chunk<Module> {
  readonly current: () => Module | null;
  /** For a use that is waiting: a failure may reload the page once to get a fresh build. */
  readonly load: () => Promise<Module>;
  /** For a use that may come: a failure stays silent. */
  readonly preload: () => void;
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

/**
 * The chunk's module once it is in memory, fetched as soon as it is `wanted`. What it draws then
 * appears whole: nothing stands in for it, so nothing moves when it arrives.
 */
export function useChunk<Module>(chunk: Chunk<Module>, wanted: boolean): Module | null {
  const module = useSyncExternalStore(chunk.subscribe, chunk.current);
  const missing = wanted && module === null;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- fetches the code from the server while something on screen waits for it
  useEffect(() => {
    if (missing) void chunk.load().catch(() => undefined);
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
): (props: Props) => ReactNode {
  return function ChunkComponent(props) {
    const module = useChunk(chunk, true);
    return module === null ? null : createElement(pick(module), props);
  };
}
