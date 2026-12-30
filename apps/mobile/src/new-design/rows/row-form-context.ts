import { type ComponentType, createContext, use } from "react";

import type { ListRowLayoutProps } from "../../components/ui/ListRowLayout.types";
import type { ListSectionProps } from "../../components/ui/ListSection.types";
import { useInFramePage } from "../frame/new-frame-context";

/** What today's list pieces draw in their place, in a page of the new design. */
export interface RowFormParts {
  readonly Section: ComponentType<ListSectionProps>;
  readonly Layout: ComponentType<ListRowLayoutProps>;
  readonly Chevron: ComponentType;
}

/** Given by the page, so that the shared pieces load nothing of the new design themselves. */
export const RowFormContext = createContext<RowFormParts | null>(null);

/**
 * Set where today's shared list pieces draw themselves in the new design's row form: no card, no
 * line, everything on the page's gutter. Sheets opened from such a page keep their own look.
 */
export function useRowFormParts(): RowFormParts | null {
  const inPage = useInFramePage();
  const parts = use(RowFormContext);
  return inPage ? parts : null;
}

export const useRowForm = (): boolean => useRowFormParts() !== null;
