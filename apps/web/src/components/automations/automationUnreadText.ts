import { useGT } from "gt-react";

/** What is said wherever a version nobody can read is about to be replaced or deleted. */
export function useUnreadText() {
  const gt = useGT();
  return {
    // Made by a newer Yunoo, it reads again once this one is as new.
    updateFirst: gt`If the Yunoo it runs on is not up to date, update it first: that may be enough.`,
    /** The draft of the editor is published in its place. */
    draftTakesOver: gt`The version that was running can no longer be read. The draft on screen takes its place: it may hold changes you have not published yet.`,
  };
}
