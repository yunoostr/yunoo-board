import { useMediaQuery } from "~/hooks/useMediaQuery";

/**
 * Whether the message field is one row, with what it runs on below.
 * A phone-width window keeps the layout that collapses until it is tapped.
 */
export function useNewComposerLayout(): boolean {
  const phoneWidth = useMediaQuery("max-sm");
  return !phoneWidth;
}
