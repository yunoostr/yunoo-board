import { useEffect, useEffectEvent, useRef } from "react";

export interface DesignChange<Value> {
  /** Shown on the drawing while a hand still looks for it. Null gives that up. */
  readonly onPreview: (value: Value | null) => void;
  /** Once for each drag, or key held down. */
  readonly onCommit: (value: Value) => void;
}

/**
 * A value looked for with a slider: shown as it goes and kept once, at the end. Nothing of it stays
 * when what holds the slider closes meanwhile, as it does with Escape.
 */
export function useLookedFor<Value>(
  { onPreview, onCommit }: DesignChange<Value>,
  /** Still there while it fades out, with a drag that may go on. */
  isClosing: boolean,
) {
  /** Chosen and not sent yet. */
  const latest = useRef<{ readonly value: Value } | null>(null);
  const giveUp = useEffectEvent(() => {
    if (latest.current !== null) onPreview(null);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the only sign that the whole panel went away in the middle of a drag
  useEffect(() => () => giveUp(), []);
  const keep = () => {
    const last = latest.current;
    latest.current = null;
    if (last !== null && !isClosing) onCommit(last.value);
  };
  return {
    look: (value: Value) => {
      if (isClosing) return;
      latest.current = { value };
      onPreview(value);
    },
    keep,
    /** The end of a held key. Not of one that only goes with a drag, such as Shift. */
    onKeyUp: ({ key }: { readonly key: string }) => {
      if (!["Shift", "Control", "Alt", "Meta"].includes(key)) keep();
    },
  };
}
