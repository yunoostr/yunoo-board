import { createContext } from "react";

/** The brief of the open step written over the steps, with more room than in its column. */
export interface LargeBriefPlace {
  /** Where it is written while it is large; null while it is in its column. */
  readonly place: HTMLElement | null;
  readonly open: () => void;
  readonly close: () => void;
}

/** Null where there is no room for it, or nothing to write in. */
export const LargeBrief = createContext<LargeBriefPlace | null>(null);
