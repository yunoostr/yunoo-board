/**
 * The floating view of the last thing a bot showed in the chat on screen: a file, the changes, a
 * terminal or a pull request. The browser, a device and the design have a view of their own.
 */
import type { ThreadStructureVisibleTurnItem } from "@yunoo/client-runtime/state/models";
import { isCompleteTurnItemRow } from "@yunoo/client-runtime/state/threads";
import type { RunId, ScopedThreadRef } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { useEffect } from "react";

import { getClientSettings } from "~/hooks/useSettings";
import { keptByThread } from "~/lib/keptByThread";
import { type ShownItem, usePreviewMiniPlayerStore } from "~/previewMiniPlayerStore";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "~/rightPanelLayout";
import { selectActiveRightPanelSurface, useRightPanelStore } from "~/rightPanelStore";

import { panelSurfaceShows } from "../preview/panelSurfaceShows";

/** The last thing each chat had in front, and when: a reload does not bring it back. */
const lastSeen = keptByThread("yunoo:shown-mini-seen:v1");

const momentOf = (item: ShownItem) => `${item.id} ${DateTime.formatIso(item.updatedAt)}`;
const closedMark = (item: ShownItem) => `${item.id} closed`;

/** The last thing shown in a turn. Only a tool without a view of its own counts. */
export function latestShown(
  rows: ReadonlyArray<ThreadStructureVisibleTurnItem>,
  runId: RunId | null,
): ShownItem | null {
  let latest: ShownItem | null = null;
  for (const row of rows) {
    if (row.item.runId !== runId || !isCompleteTurnItemRow(row)) continue;
    const { item } = row;
    if (item.type !== "shown" || item.target === null) continue;
    if (item.target.tool === "design" || item.target.tool === "browser") continue;
    if (latest === null || !DateTime.isLessThan(item.updatedAt, latest.updatedAt)) latest = item;
  }
  return latest;
}

/** Brings something that was just shown in front, unless it is open beside the chat already. */
export function floatShown(threadRef: ScopedThreadRef, item: ShownItem, cwd: string) {
  if (
    !getClientSettings().browserAutoShowFloatingPreview ||
    window.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY).matches
  ) {
    return;
  }
  const seen = lastSeen.get(threadRef);
  if (seen === momentOf(item) || seen === closedMark(item)) return;
  lastSeen.set(threadRef, momentOf(item));
  const source = { kind: "shown", item, cwd } as const;
  const surface = selectActiveRightPanelSurface(
    useRightPanelStore.getState().byThreadKey,
    threadRef,
  );
  if (panelSurfaceShows(surface, source)) return;
  usePreviewMiniPlayerStore.getState().open(threadRef, source);
}

/** Closed by hand, the view only comes back for something else, or in another turn. */
export function closeShownMiniView(threadRef: ScopedThreadRef, item: ShownItem) {
  lastSeen.set(threadRef, closedMark(item));
  usePreviewMiniPlayerStore.getState().close(threadRef);
}

/** Follows what the bot of the open chat shows. Null for a chat without a floating view. */
export function useShownMiniView(
  threadRef: ScopedThreadRef | null,
  item: ShownItem | null,
  cwd: string | undefined,
) {
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- what a bot shows arrives from the server, and opens the floating view once
  useEffect(() => {
    if (threadRef !== null && item !== null && cwd !== undefined) floatShown(threadRef, item, cwd);
  }, [threadRef, item, cwd]);
}

export const resetShownMiniViewForTests = lastSeen.resetForTests;
