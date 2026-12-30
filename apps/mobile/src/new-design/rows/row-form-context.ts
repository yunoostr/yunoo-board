import { createContext, use } from "react";

import { useInFramePage } from "../frame/new-frame-context";

export const RowFormContext = createContext(false);

/**
 * Whether today's shared list pieces draw themselves in the new design's row form: no card, no
 * line, everything on the page's gutter. Sheets opened from such a page keep their own look.
 */
export function useRowForm(): boolean {
  const inPage = useInFramePage();
  return use(RowFormContext) && inPage;
}
