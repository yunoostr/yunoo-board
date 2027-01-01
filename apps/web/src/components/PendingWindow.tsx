import {
  type ComponentType,
  createElement,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
} from "react";
import { createPortal } from "react-dom";

import { type Chunk, useLoadedChunk } from "../lib/chunk";
import { reportChunkFailure } from "../lib/chunkFailure";
import { holdKeys } from "../lib/keyHold";

/**
 * Stands in, unseen, for a window that was asked for while its code is on its way. As behind the
 * window itself, nothing reaches the page: a click or Escape cancels the request, other keys are
 * held back. Focus stays where it was. A failed load cancels too, with a message.
 */
export function PendingWindow({
  load,
  onCancel,
  onKey,
}: {
  readonly load: () => Promise<unknown>;
  readonly onCancel: () => void;
  readonly onKey?: (event: KeyboardEvent) => void;
}) {
  const cancel = useEffectEvent(onCancel);
  const handleKey = useEffectEvent((event: KeyboardEvent) => onKey?.(event));
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- holds the page's keys back from the commit that asks for the window until the one that shows it
  useLayoutEffect(
    () => holdKeys({ onEscape: () => cancel(), onKey: (event) => handleKey(event) }),
    [],
  );
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- fetches the window's code while it is waited for
  useEffect(() => {
    let waiting = true;
    load().catch(() => {
      if (!waiting) return;
      cancel();
      reportChunkFailure();
    });
    return () => {
      waiting = false;
    };
  }, [load]);
  return createPortal(
    <div
      aria-hidden
      className="fixed inset-0 z-[60] [-webkit-app-region:no-drag]"
      data-pending-window=""
      // A press would take focus from the page before the click cancels.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onCancel}
    />,
    document.body,
  );
}

/** A window from a chunk, with the same props: pending until its code is in memory. */
export function chunkWindow<Module, Props extends object>(
  chunk: Chunk<Module>,
  pick: (module: Module) => ComponentType<Props>,
  cancel: (props: Props) => void,
): (props: Props) => ReactNode {
  return function ChunkWindow(props) {
    const module = useLoadedChunk(chunk);
    return module === null ? (
      <PendingWindow load={chunk.load} onCancel={() => cancel(props)} />
    ) : (
      createElement(pick(module), props)
    );
  };
}
