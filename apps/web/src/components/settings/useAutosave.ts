import { useEffect, useRef, useState } from "react";

const SAVE_DELAY_MS = 600;

/**
 * A field that saves itself shortly after typing stops, on blur and when it unmounts.
 * `save` resolves to an error message, or null once saved. The typed text stays on screen either way.
 */
export function useAutosave(initial: string, save: (value: string) => Promise<string | null>) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<{ value: string; save: typeof save } | null>(null);

  const flush = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const job = pending.current;
    pending.current = null;
    if (job !== null) void job.save(job.value).then(setError);
  };

  const onChange = (next: string) => {
    setValue(next);
    setError(null);
    pending.current = { value: next, save };
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_DELAY_MS);
  };

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- saves the last edit when the page closes before the delay ends
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
      const job = pending.current;
      if (job !== null) void job.save(job.value);
    },
    [],
  );

  return { value, error, onChange, onBlur: flush };
}
