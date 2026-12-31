import type { DesignElements, DesignFile } from "@yunoo/client-runtime/state/design";
import { scopedThreadKey } from "@yunoo/client-runtime/environment";
import type { DesignTarget, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { useEffect, useRef } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import {
  type ComposerThreadTarget,
  composerDraftHasUserContent,
  composerTargetKey,
  useComposerDraftStore,
} from "~/composerDraftStore";

import { designCamera } from "../designCameras";
import { useDesignPage } from "../designPage";
import { uprightAround } from "../designGeometry";
import { designTree, placeOf } from "../designTree";
import { type DesignSize, fitted, revealed } from "../designView";
import { miniFrame } from "../mini/miniFrame";
import { designElementRecord } from "@yunoo/client-runtime/state/design-comments";
import { isSameDesign } from "./designElementRecord";
import { settleDesignElementRequest, useDesignElementRequest } from "./designElementRequest";
import { deselectInDraft, selectInDraft, selectSeveralInDraft } from "./designSelection";

const SEVERAL = Symbol("several");

type Chosen = string | typeof SEVERAL | null;

interface Told {
  readonly selection: ReadonlyArray<string>;
  /** The message that was there when it was made, */
  readonly draftKey: string | null;
  /** and what that message knows of it. Null too when it has nothing to know. */
  readonly chosen: Chosen;
  /** The message cannot take it yet. */
  readonly isWaiting: boolean;
}

export interface DesignInMessages {
  readonly design: DesignTarget;
  readonly threadId: ThreadId;
  /** The message a selection goes into. */
  readonly draftTarget: ComposerThreadTarget;
  /** Whether someone can read it there. The bot of a new thread can be chosen after the element. */
  readonly canPointAt: boolean;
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
  selection,
  chosenIds,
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
  /** The list as it was last set by hand. It stays the same one when an element of it goes. */
  readonly selection: ReadonlyArray<string>;
  /** What it stands for now: what is still there, without what is inside another one of it. */
  readonly chosenIds: ReadonlyArray<string>;
  /** A version is shown in place of the present drawing. */
  readonly isLooking: boolean;
  readonly onLeaveVersion: (() => void) | undefined;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const { show: showPage } = useDesignPage(fileKey);
  const design = messages?.design ?? null;
  const draftTarget = messages?.draftTarget ?? null;

  const draftKey = draftTarget === null ? null : composerTargetKey(draftTarget);
  const canPointAt = messages?.canPointAt === true;
  const present = chosenIds.length > 1 ? SEVERAL : (chosenIds[0] ?? null);
  /** Only a selection set by hand in the present drawing changes a message: the one being written. */
  const told = useRef<Told>({ selection, draftKey, chosen: null, isWaiting: false });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- listens to the draft, which lives outside React: once it is sent or emptied, the next message knows nothing of the selection
  useEffect(() => {
    if (draftTarget === null) return;
    const hasContent = () =>
      composerDraftHasUserContent(useComposerDraftStore.getState().getComposerDraft(draftTarget));
    let had = hasContent();
    return useComposerDraftStore.subscribe(() => {
      const has = hasContent();
      if (had && !has) told.current = { ...told.current, chosen: null, isWaiting: false };
      had = has;
    });
  }, [draftTarget]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the draft lives outside React, and a selection can wait there for a bot, or for the server to save an element just drawn
  useEffect(() => {
    const last = told.current;
    const isNew = last.selection !== selection;
    const isSameDraft = last.draftKey === draftKey;
    if (!isNew && !last.isWaiting) return;
    if (isNew ? isLooking : !isSameDraft) {
      told.current = { selection, draftKey, chosen: null, isWaiting: false };
      return;
    }
    const chosen = (isNew ? null : last.chosen) ?? present;
    const element = typeof chosen === "string" ? file?.elements.get(chosen) : null;
    if (
      !canPointAt ||
      isLooking ||
      // Just drawn, and not deleted since.
      (element === undefined && present === chosen) ||
      (chosen === null && selection.length > 0)
    ) {
      told.current = { selection, draftKey, chosen, isWaiting: true };
      return;
    }
    told.current = { selection, draftKey, chosen, isWaiting: false };
    // The same one again does not bring back a label that was taken away.
    const isKnown = isNew && isSameDraft && !last.isWaiting && last.chosen === chosen;
    if (element === undefined || (element !== null && isKnown)) return;
    if (design === null || draftTarget === null) return;
    const store = useComposerDraftStore.getState();
    const { prompt = "", designElements = [] } = store.getComposerDraft(draftTarget) ?? {};
    // Comments taken back from the queue: each keeps the element it is about.
    if (designElements.some(({ commentId }) => commentId !== undefined)) return;
    const draft = { prompt, designElements };
    const next =
      element !== null
        ? selectInDraft(draft, designElementRecord({ environmentId, design, element }))
        : chosen === SEVERAL
          ? selectSeveralInDraft(draft)
          : deselectInDraft(draft);
    if (next !== null) store.setDesignElements(draftTarget, next.designElements, next.prompt);
  }, [
    canPointAt,
    design,
    draftKey,
    draftTarget,
    environmentId,
    file,
    isLooking,
    present,
    selection,
  ]);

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
    if (request.design === null) {
      // Someone follows a bot: they look where it was, and choose nothing for their message.
      const pageId = pageOf(elements, request.elementId) ?? pageOf(elements, request.pageId ?? "");
      if (request.environmentId !== environmentId || pageId === null) {
        toastManager.add(
          stackedThreadToast({
            type: "info",
            title: gt`This page is not in this design`,
            description: gt`It was deleted, or it is in the design of another task.`,
          }),
        );
        return;
      }
      showDesignPage(fileKey, pageId);
      if (pageId === request.elementId || !elements.has(request.elementId)) return;
      const view = miniFrame(designTree(elements, pageId, fonts), request.elementId, size);
      if (view !== null) designCamera(`${environmentId}:${pageId}`).set(view);
      return;
    }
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
    showPage(pageId);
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
    fonts,
    gt,
    isLooking,
    onLeaveVersion,
    onSelect,
    request,
    showPage,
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
