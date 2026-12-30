import type { DesignElements } from "@yunoo/client-runtime/state/design";
import type { DesignElement } from "@yunoo/contracts";

import type { DesignPlace } from "./DesignWebView";

/** The name that was given to a page or a screen, or null. */
export const designName = ({ props }: DesignElement): string | null =>
  typeof props.name === "string" && props.name !== "" ? props.name : null;

/** The page that holds an element, and the screen on it. */
export function placeOfElement(elements: DesignElements, elementId: string): DesignPlace {
  let screenId: string | null = null;
  let at = elements.get(elementId);
  while (at !== undefined && at.parentId !== null) {
    screenId = at.id;
    at = elements.get(at.parentId);
  }
  return { pageId: at?.id ?? null, screenId };
}
