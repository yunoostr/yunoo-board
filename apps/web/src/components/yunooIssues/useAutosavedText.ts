import { useRef, useState } from "react";

const SAVE_DELAY_MS = 600;

/**
 * Text typed in a field and saved shortly after the last key, or at once when the field is left.
 * The typed text stays on screen until a save succeeds; a failed save is tried again at the next
 * key or when the field is left.
 */
export function useAutosavedText(value: string, save: (text: string) => Promise<boolean>) {
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unsaved = useRef<string | null>(null);

  const flush = async (): Promise<boolean> => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const text = unsaved.current;
    if (text === null) return true;
    const saved = await save(text);
    if (saved && unsaved.current === text) unsaved.current = null;
    setFailed(!saved);
    return saved;
  };

  return {
    text: draft ?? value,
    /** The last save failed and the typed text has not reached the server. */
    failed,
    change: (text: string) => {
      setDraft(text);
      unsaved.current = text;
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    /** Saves what is pending; once nothing is left to save, shows the saved text again. */
    commit: async () => {
      if ((await flush()) && unsaved.current === null) setDraft(null);
    },
  };
}
