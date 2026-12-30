import { useRef } from "react";

/**
 * What a row of a sheet does, run once the sheet is gone: UIKit drops a page or a dialog shown
 * while one leaves.
 */
export function useSheetChoice(onClose: () => void) {
  const chosen = useRef<(() => void) | null>(null);
  return {
    choose: (action: () => void) => () => {
      chosen.current = action;
      onClose();
    },
    onClosed: () => {
      const action = chosen.current;
      chosen.current = null;
      action?.();
    },
  };
}
