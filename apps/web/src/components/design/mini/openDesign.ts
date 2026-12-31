import { scopedThreadKey } from "@yunoo/client-runtime/environment";
import type { DesignElementId, ScopedThreadRef } from "@yunoo/contracts";

import { usePreviewMiniPlayerStore } from "~/previewMiniPlayerStore";
import { useRightPanelStore } from "~/rightPanelStore";

import { requestDesignElement } from "../messages/designElementRequest";
import { followedHand } from "./designMiniViews";

/** Opens the design beside a chat, on a page of it or on an element of that page. */
export function openDesignAt(
  threadRef: ScopedThreadRef,
  {
    pageId,
    elementId = pageId,
  }: { readonly pageId: DesignElementId; readonly elementId?: DesignElementId },
) {
  requestDesignElement({
    environmentId: threadRef.environmentId,
    design: null,
    pageId,
    elementId,
    threadKey: scopedThreadKey(threadRef),
  });
  const floating = usePreviewMiniPlayerStore.getState();
  if (floating.byThreadKey[scopedThreadKey(threadRef)]?.source.kind === "design") {
    floating.close(threadRef);
  }
  useRightPanelStore.getState().open(threadRef, "design");
}

/** The full Design, where the floating view was. */
export function openFollowedDesign(threadRef: ScopedThreadRef) {
  const hand = followedHand(threadRef);
  if (hand !== null) openDesignAt(threadRef, hand);
}
