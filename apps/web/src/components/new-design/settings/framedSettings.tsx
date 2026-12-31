import { createContext, use, type ReactNode } from "react";

/** The title above a settings page in the new frame. Null in the current design. */
export const FramedSettingsHeading = createContext<ReactNode>(null);

export function useFramedSettingsHeading() {
  return use(FramedSettingsHeading);
}
