import type { DesignElements, DesignFile } from "@yunoo/client-runtime/state/design";
import { scopedThreadKey } from "@yunoo/client-runtime/environment";
import type { DesignTarget, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { useEffect, useRef } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { type ComposerThreadTarget, useComposerDraftStore } from "~/composerDraftStore";

import { designCamera, showDesignPage } from "../designCameras";
import { uprightAround } from "../designGeometry";
import { designTree, placeOf } from "../designTree";
import { type DesignSize, fitted, revealed } from "../designView";
import { designElementRecord, isSameDesign } from "./designElementRecord";
import { settleDesignElementRequest, useDesignElementRequest } from "./designElementRequest";
import { deselectInDraft, selectInDraft, selectSeveralInDraft } from "./designSelection";

const SEVERAL = Symbol("several");

export interface DesignInMessages {
  readonly design: DesignTarget;
  readonly threadId: ThreadId;
  /** The message a selection goes into. Null where nobody could read it. */
  readonly draftTarget: ComposerThreadTarget | null;
}

/** What is selected goes into the message being written, and a message can show an element here. */
export function useDesignInMessages({
  environmentId,
  fileKey,
  messages,
  file,
  elements,
  fonts,
  size,
  selectedId,
  hasSeveral,
  isLooking,
  onLeaveVersion,
  onSelect,
}: {
  readonly environmentId: EnvironmentId;
  readonly fileKey: string;
  readonly messages: DesignInMessages | undefined;
  /** The one the server has: only what is saved can be sent. */
  readonly file: DesignFile | null;
  readonly elements: DesignElements;
  readonly fonts: number;
  readonly size: DesignSize | null;
  /** Null for none, and for several. */
  readonly selectedId: string | null;
  readonly hasSeveral: boolean;
  /** A version is shown in place of the present drawing. */
  readonly isLooking: boolean;
  readonly onLeaveVersion: (() => void) | undefined;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const design = messages?.design ?? null;
  const draftTarget = messages?.draftTarget ?? null;

  const selection = hasSeveral ? SEVERAL : selectedId;
  /** The selection the message has heard of: the same one is not put there twice. */
  const told = useRef<string | typeof SEVERAL | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the draft lives outside React, and an element just drawn is only put there once the server has saved it
  useEffect(() => {
    if (design === null || draftTarget === null || isLooking || told.current === selection) return;
    const element =
      selection === null || selection === SEVERAL ? null : file?.elements.get(selection);
    if (element === undefined) return;
    const before = told.current;
    told.current = selection;
    const store = useComposerDraftStore.getState();
    const { prompt = "", designElements = [] } = store.getComposerDraft(draftTarget) ?? {};
    const draft = { prompt, designElements };
    const next =
      element !== null
        ? selectInDraft(draft, designElementRecord({ environmentId, design, element }))
        : selection === SEVERAL
          ? selectSeveralInDraft(draft)
          : before === null || before === SEVERAL
            ? null
            : deselectInDraft(draft, before);
    if (next !== null) store.setDesignElements(draftTarget, next.designElements, next.prompt);
  }, [design, draftTarget, environmentId, file, isLooking, selection]);

  const request = useDesignElementRequest(
    messages === undefined ? "" : scopedThreadKey({ environmentId, threadId: messages.threadId }),
  );
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- answers a press on a message once the file and the size of the canvas are known, which can be long after it
  useEffect(() => {
    if (request === null || design === null || file === null || size === null) return;
    if (isLooking) {
      // The message is about the present drawing.
      onLeaveVersion?.();
      return;
    }
    settleDesignElementRequest(request);
    const isHere = request.environmentId === environmentId && isSameDesign(request.design, design);
    const pageId = isHere ? pageOf(elements, request.elementId) : null;
    const tree = pageId === null ? null : designTree(elements, pageId, fonts);
    const node = tree?.nodes.get(request.elementId);
    if (pageId === null || tree === null || node === undefined) {
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: isHere ? gt`This element was deleted` : gt`This element is in another design`,
          description: isHere
            ? gt`It is no longer in the design. An older version may still have it.`
            : gt`Open a thread of its project to see it.`,
        }),
      );
      return;
    }
    showDesignPage(fileKey, pageId);
    onSelect(request.elementId);
    const camera = designCamera(`${environmentId}:${pageId}`);
    const view = camera.get();
    const place = uprightAround(placeOf(tree, node));
    // Among everything, on a phone, it can be a few pixels wide.
    const isTiny =
      view === null ||
      Math.max(place.width / size.width, place.height / size.height) * view.zoom < 0.25;
    camera.set(
      isTiny ? fitted(place, size, Math.max(1, view?.zoom ?? 1)) : revealed(view, place, size),
    );
  }, [
    design,
    elements,
    environmentId,
    file,
    fileKey,
    fonts,
    gt,
    isLooking,
    onLeaveVersion,
    onSelect,
    request,
    size,
  ]);
}

/** Null for an element that is gone. */
function pageOf(elements: DesignElements, id: string): string | null {
  let element = elements.get(id);
  while (element !== undefined && element.parentId !== null) {
    element = elements.get(element.parentId);
  }
  return element?.id ?? null;
}
