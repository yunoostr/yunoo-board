import { createContext, use, type ReactNode } from "react";

/** Set by the frame around its pages. Kept apart from it, so a sheet does not load the frame. */
export const RestoreSurfaceContext = createContext<((children: ReactNode) => ReactNode) | null>(
  null,
);

/** Gives a sheet opened from a page its own colors and header back. Does nothing elsewhere. */
export function OutsideFrameSurface(props: { readonly children: ReactNode }) {
  const restore = use(RestoreSurfaceContext);
  return restore ? restore(props.children) : props.children;
}
