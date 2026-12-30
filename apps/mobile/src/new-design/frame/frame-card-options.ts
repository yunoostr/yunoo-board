import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";

/** A page's native options as a card of the new frame, on both platforms. */
export function frameCardOptions(
  options: NativeStackNavigationOptions,
  page: {
    readonly canvas: string;
    /** The page guards something unsaved, and asks before it closes. */
    readonly guarded: boolean;
  },
): NativeStackNavigationOptions {
  return {
    ...options,
    contentStyle: { backgroundColor: page.canvas },
    // The current design swaps its lists in place; here they are pages like others.
    ...(options.animation === "none" ? { animation: "default" } : undefined),
    // UIKit refuses the swipe of a guarded page and reports it: the page then asks, as it does
    // for "‹" and for Android's Back. With the gesture off, the swipe would do nothing.
    ...(page.guarded ? { gestureEnabled: true } : undefined),
  };
}
