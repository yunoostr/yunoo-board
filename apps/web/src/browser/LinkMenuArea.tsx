import type { ScopedThreadRef } from "@yunoo/contracts";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { msg } from "gt-react";
import type { ComponentProps, MouseEvent } from "react";

import { recordVisitForThread } from "~/browserHistoryStore";
import {
  resolveExternalWebLinkHref,
  webLinkMenuItems,
  type WebLinkAction,
} from "~/components/chat/externalLinkContextMenu";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { m } from "~/i18n/messages";
import { readLocalApi } from "~/localApi";
import { previewEnvironment } from "~/state/preview";
import { useAtomCommand } from "~/state/use-atom-command";

import { canOpenLinksInApp } from "./browserLinkTarget";
import { openUrlInPreview } from "./openFileInPreview";
import { hasSelectedTextAt } from "./selectionAtPoint";
import { useOpenInSystemBrowser } from "./useOpenInSystemBrowser";

/** Does what the person picked for a web link, whatever the "Open links in" setting says. */
export function useWebLinkAction(
  threadRef: ScopedThreadRef | null | undefined,
): (action: WebLinkAction, url: string) => Promise<void> {
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const openInSystemBrowser = useOpenInSystemBrowser(threadRef?.environmentId ?? null);
  const run = async (action: WebLinkAction, url: string) => {
    if (action === "copy-link") {
      await writeTextToClipboard(url, {
        target: "link",
        unavailableMessage: msg("Clipboard API is unavailable while copying link."),
        failureMessage: msg("Failed to copy link to the clipboard."),
      });
      return;
    }
    if (action === "open-external" || !threadRef) {
      await openInSystemBrowser(url);
      return;
    }
    const result = await openUrlInPreview({ threadRef, url, openPreview });
    if (result._tag === "Success") recordVisitForThread(threadRef, url);
    else if (!isAtomCommandInterrupted(result)) throw squashAtomCommandFailure(result);
  };
  return (action, url) =>
    run(action, url).catch((cause: unknown) => {
      console.error(cause);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title:
            action === "copy-link"
              ? m(msg("Could not copy the link"))
              : m(msg("Unable to open link")),
          description: thrownErrorMessage(cause, m) ?? m(msg("An error occurred.")),
        }),
      );
    });
}

type LinkMenuEvent = Pick<MouseEvent, "type" | "button" | "detail" | "clientX" | "clientY"> & {
  readonly nativeEvent?: Event;
  readonly preventDefault: () => void;
  readonly stopPropagation: () => void;
};

export function useLinkContextMenu(
  threadRef: ScopedThreadRef | null | undefined,
): (event: LinkMenuEvent, url: string) => void {
  const runAction = useWebLinkAction(threadRef);
  return (event, url) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();
    void api.contextMenu
      .show(
        webLinkMenuItems({ canOpenInPreview: canOpenLinksInApp(threadRef) }),
        { x: event.clientX, y: event.clientY },
        contextMenuSourceOf(event),
      )
      .then((action) => (action === null ? undefined : runAction(action, url)))
      .catch((cause: unknown) => console.error(cause));
  };
}

/**
 * Gives every web link inside it the same right-click menu, unless the link has its own. A button
 * that opens a link names it in `data-link-href`.
 */
export function LinkMenuArea({
  threadRef,
  ...props
}: Omit<ComponentProps<"div">, "onContextMenu"> & {
  readonly threadRef: ScopedThreadRef | null | undefined;
}) {
  const showMenu = useLinkContextMenu(threadRef);
  return (
    <div
      {...props}
      onContextMenu={(event) => {
        // Not `instanceof`: a thread pop-out's elements belong to another window.
        if (event.defaultPrevented || !("closest" in event.target)) return;
        const target = event.target as Element;
        // Selected text keeps the usual menu, which can copy it.
        if (hasSelectedTextAt(target.ownerDocument, event.clientX, event.clientY)) return;
        const link = target.closest("a[href], [data-link-href]");
        const url = resolveExternalWebLinkHref(
          link?.getAttribute("data-link-href") ?? link?.getAttribute("href"),
        );
        if (url !== null) showMenu(event, url);
      }}
    />
  );
}
