import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useNewDesign } from "~/hooks/useNewDesign";

/**
 * Whether the message field takes the new design's layout: one row, with what it runs on below.
 * A phone-width window keeps the layout that collapses until it is tapped.
 */
export function useNewComposerLayout(): boolean {
  const newDesign = useNewDesign();
  const phoneWidth = useMediaQuery("max-sm");
  return newDesign && !phoneWidth;
}
