import { NativeStackScreenOptions } from "../native/StackHeader";

const NO_SYSTEM_BAR = { headerShown: false } as const;

/**
 * A sheet that is a route of its own gets the system's bar on iOS, clear and over the content: it
 * would lie over the title and the cross the sheet draws. `sheet-bars.test.ts` asks for this one
 * in every such sheet of the new design.
 */
export function HideSystemBar() {
  return <NativeStackScreenOptions options={NO_SYSTEM_BAR} />;
}
