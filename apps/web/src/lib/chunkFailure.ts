import { msg } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { m } from "../i18n/messages";
import { chunkLoadState } from "./chunkReloadGuard";

/** Says that something asked for cannot show, unless the page is about to reload to get it. */
export function reportChunkFailure(): void {
  if (chunkLoadState.reloadScheduled) return;
  toastManager.add({
    // Several parts of one screen can fail together.
    id: "chunk-load-failed",
    type: "error",
    title: m(msg("This part of the app could not load. Reload the app and try again.")),
  });
}
