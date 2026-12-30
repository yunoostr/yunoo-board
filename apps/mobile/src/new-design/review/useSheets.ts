import { useRef, useState } from "react";

/**
 * The sheets of a page, one open at a time. What a sheet leads to starts once it has left the
 * screen: a page pushed or a question asked under a sheet that is leaving can be lost.
 */
export function useSheets<Name extends string>() {
  const [open, setOpen] = useState<Name | null>(null);
  const next = useRef<(() => void) | null>(null);
  const close = () => setOpen(null);
  const props = (name: Name) => ({
    open: open === name,
    onClose: close,
    onClosed: () => {
      const run = next.current;
      next.current = null;
      run?.();
    },
    /** The first touch decides; the next ones find the sheet leaving. */
    onLeave: (then: () => void) => {
      if (next.current) return;
      next.current = then;
      close();
    },
  });
  return { show: setOpen, props };
}

export type PullRequestSheetName = "checks" | "reviewers" | "branch" | "stack" | "ask" | "merge";
/** The sheets of a pull request's page, shared by its rows, its menu and its foot. */
export type PullRequestSheetsState = ReturnType<typeof useSheets<PullRequestSheetName>>;
