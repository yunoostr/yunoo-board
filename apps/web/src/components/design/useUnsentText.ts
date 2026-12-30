import { type SyntheticEvent, useEffect, useEffectEvent, useRef } from "react";

/**
 * Sends what was typed in a field that goes away before it loses focus, as when a shortcut closes
 * the panel: React drops the `blur` of a field it removes.
 */
export function useUnsentText(send: (text: string) => void) {
  const unsent = useRef<string | null>(null);
  const sendLast = useEffectEvent(() => {
    if (unsent.current !== null) send(unsent.current);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the only sign that React removed the field
  useEffect(() => () => sendLast(), []);
  const forget = () => {
    unsent.current = null;
  };
  return {
    /** For what was typed and sent some other way, or given up. */
    forget,
    /** To spread on the field, whose own `blur` sends what it holds. */
    field: {
      onInput: (event: SyntheticEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        unsent.current = event.currentTarget.value;
      },
      onBlurCapture: forget,
    },
  };
}
