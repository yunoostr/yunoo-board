import { scopeThreadRef } from "@yunoo/client-runtime/environment";

import { rightPanelChunk } from "./components/chat/rightPanelChunk";
import { useComposerDraftStore } from "./composerDraftStore";
import { isRightPanelOpen } from "./rightPanelStore";
import type { AppRouter } from "./router";
import { resolveActiveThreadRouteRef, resolveThreadRouteTarget } from "./threadRoutes";

/** How long a slow connection may hold the first render; the panel then comes when it can. */
const LONGEST_WAIT_MS = 2_000;

/**
 * Fetches, beside the route, what the opened page shows from its first frame, so the page appears
 * whole instead of making room for it later. Never rejects: the page can still open without it.
 */
export function loadFirstFrameChunks(router: AppRouter): Promise<unknown> {
  const { routeParams } = router.getMatchedRoutes(router.state.location.pathname);
  const target = resolveThreadRouteTarget(routeParams);
  const draft =
    target?.kind === "draft"
      ? useComposerDraftStore.getState().getDraftSession(target.draftId)
      : null;
  const threadRef =
    resolveActiveThreadRouteRef(target, draft) ??
    (draft ? scopeThreadRef(draft.environmentId, draft.threadId) : null);
  if (!isRightPanelOpen(threadRef)) return Promise.resolve();
  return Promise.race([
    rightPanelChunk.load().catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, LONGEST_WAIT_MS)),
  ]);
}
