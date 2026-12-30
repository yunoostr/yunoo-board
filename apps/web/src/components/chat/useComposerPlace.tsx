import { type ReactNode, type Ref, type RefCallback, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

interface ComposerPlace {
  readonly node: HTMLElement;
  readonly home: RefCallback<HTMLElement>;
  /** A ref for an element that shows the composer for as long as it is on the page. */
  readonly slot: RefCallback<HTMLElement>;
  /** Someone is at the composer in the slot, or in a menu it opened, and has gone nowhere else. */
  readonly isInUse: () => boolean;
  /** For what happens in the composer and in its menus, which stand elsewhere on the page. */
  readonly onUse: () => void;
  readonly setDraft: (draft: string) => void;
}

/**
 * Lets a panel that covers the conversation show the thread's own composer. It is one composer,
 * moved and never mounted again: a draft, a dictation, a file being added or a send that waits for
 * one goes on across the move.
 */
export function useComposerPlace(): ComposerPlace & { readonly isAway: boolean } {
  const [isAway, setIsAway] = useState(false);
  const [place] = useState(() => createComposerPlace(setIsAway));
  return { ...place, isAway };
}

/** Where the composer stands as long as no slot takes it. */
export function ComposerLane({
  ref,
  draft,
  place: { home, node, onUse, setDraft },
  children,
}: {
  readonly ref: Ref<HTMLDivElement>;
  /** The key of the draft the composer writes in. */
  readonly draft: string;
  readonly place: ComposerPlace;
  readonly children: ReactNode;
}) {
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a move in the same commit tells by it whether the composer went to another draft
  useLayoutEffect(() => setDraft(draft), [draft, setDraft]);
  return (
    // React hands the events of a menu up to the composer that opened it, wherever its portal is.
    <div
      ref={ref}
      className="chat-composer-lane w-full"
      onFocusCapture={onUse}
      onPointerDownCapture={onUse}
    >
      <div ref={home} className="contents" />
      {createPortal(children, node)}
    </div>
  );
}

/**
 * A node that moves loses its selection, and in some browsers the focus. The editor puts its own
 * selection back late or not at all, and until then a key would write at the start of the message.
 */
function readFocus(node: HTMLElement) {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !node.contains(focused)) return null;
  const text = focused.textContent;
  const selection = document.getSelection();
  const {
    anchorNode = null,
    anchorOffset = 0,
    focusNode = null,
    focusOffset = 0,
  } = selection ?? {};
  return (isSameDraft: boolean) => {
    if (document.activeElement === document.body) focused.focus({ preventScroll: true });
    // Another text comes with its own caret. A plain field keeps its selection, which is not the page's.
    if (
      isSameDraft &&
      focused.textContent === text &&
      document.activeElement === focused &&
      anchorNode !== null &&
      focusNode !== null &&
      focused.contains(anchorNode) &&
      focused.contains(focusNode) &&
      anchorOffset <= lengthOf(anchorNode) &&
      focusOffset <= lengthOf(focusNode)
    ) {
      selection?.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    }
  };
}

const lengthOf = (node: Node) =>
  node instanceof CharacterData ? node.length : node.childNodes.length;

function createComposerPlace(onAwayChange: (isAway: boolean) => void): ComposerPlace {
  const node = document.createElement("div");
  node.className = "contents";
  let home: HTMLElement | null = null;
  let slot: HTMLElement | null = null;
  let draft: string | null = null;
  let isInUse = false;
  // Runs before React's own listeners, so `onUse` has the last word on the same event.
  const onElsewhere = () => {
    isInUse = false;
  };
  const settle = () => {
    const to = slot ?? home;
    if (to === null || node.parentNode === to) return;
    const restoreFocus = readFocus(node);
    const draftBefore = draft;
    // Keeps the focus. An editor that gets it back writes its selection once more a moment later,
    // over one that was made in between.
    if (typeof to.moveBefore === "function" && to.isConnected && node.isConnected) {
      to.moveBefore(node, null);
    } else {
      to.append(node);
    }
    // Once React is done, as the place it comes to is no longer inert, and before any other key.
    if (restoreFocus !== null) queueMicrotask(() => restoreFocus(draft === draftBefore));
  };
  return {
    node,
    home: (element) => {
      home = element;
      settle();
    },
    // Its cleanup runs before the slot leaves the page, so the composer is never off the page.
    slot: (element) => {
      isInUse = node.contains(document.activeElement);
      document.addEventListener("focusin", onElsewhere, true);
      document.addEventListener("pointerdown", onElsewhere, true);
      slot = element;
      settle();
      onAwayChange(true);
      return () => {
        document.removeEventListener("focusin", onElsewhere, true);
        document.removeEventListener("pointerdown", onElsewhere, true);
        isInUse = false;
        slot = null;
        settle();
        onAwayChange(false);
      };
    },
    setDraft: (next) => {
      draft = next;
    },
    isInUse: () => isInUse,
    onUse: () => {
      // Without a slot, nothing would say that they went elsewhere.
      isInUse = slot !== null;
    },
  };
}
