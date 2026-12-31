import { createContext, use, type ReactNode } from "react";

import type { AppBarProps } from "../../components/ui/AppBar.types";

/**
 * Whether the app shows the new design's navigation: on a phone, unless it is wide enough for
 * columns. Everything else is the tablet layout: tablets at any width, and unfolded phones.
 */
export const NewFrameContext = createContext(false);

export function useNewFrame(): boolean {
  return use(NewFrameContext);
}

/**
 * Whether this tree is a page of the new frame, drawn on its single background under its header.
 * Sheets reset it: they keep their own header and colors.
 */
export const FramePageContext = createContext(false);

export function useInFramePage(): boolean {
  return use(FramePageContext);
}

/** What `AppBar` keeps about its search, whichever header draws it. */
export interface AppBarSearchControl {
  readonly searching: boolean;
  readonly open: () => void;
  readonly close: () => void;
  readonly field: ReactNode;
}

export type FrameAppBarProps = AppBarProps & { readonly searchControl?: AppBarSearchControl };

/** The header Android's `AppBar` draws in a page of the frame, handed down so it needn't load it. */
export const RenderFrameAppBarContext = createContext<
  ((props: FrameAppBarProps) => ReactNode) | null
>(null);
