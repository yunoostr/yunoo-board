import { createContext } from "react";

import type { useLinkContextMenu } from "~/browser/LinkMenuArea";

export const openLinkWindow = (url: string) =>
  void window.open(url, "_blank", "noopener,noreferrer");

/**
 * How a document viewer opens the links it draws itself. Kept apart from its provider, so the
 * viewer that the mobile app bundles alone does not pull the whole web app in.
 */
export const FileLinksContext = createContext<{
  readonly open: (url: string) => void;
  readonly showMenu: ReturnType<typeof useLinkContextMenu> | null;
}>({ open: openLinkWindow, showMenu: null });
