import { type ReactNode, type Ref, type RefCallback, useState } from "react";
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
  place: { home, node, onUse },
  children,
}: {
  readonly ref: Ref<HTMLDivElement>;
  readonly place: ComposerPlace;
  readonly children: ReactNode;
}) {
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
 * For a browser where a node that moves loses the focus and the selection. The focus alone would put
 * the caret at the start of the message until the editor corrects it: a key would write there.
 */
function readFocus(node: HTMLElement) {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !node.contains(focused)) return null;
  const selection = document.getSelection();
  const {
    anchorNode = null,
    anchorOffset = 0,
    focusNode = null,
    focusOffset = 0,
  } = selection ?? {};
  return () => {
    if (document.activeElement !== document.body) return;
    focused.focus({ preventScroll: true });
    // A plain field keeps its own selection, and the page's is then outside it.
    if (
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
  let isInUse = false;
  // Runs before React's own listeners, so `onUse` has the last word on the same event.
  const onElsewhere = () => {
    isInUse = false;
  };
  const settle = () => {
    const to = slot ?? home;
    if (to === null || node.parentNode === to) return;
    // Keeps the focus and the selection: the editor never knows that it moved.
    if (typeof to.moveBefore === "function" && to.isConnected && node.isConnected) {
      to.moveBefore(node, null);
      return;
    }
    const restoreFocus = readFocus(node);
    to.append(node);
    // Once React is done, as the place it comes to is no longer inert, and before any other key.
    if (restoreFocus !== null) queueMicrotask(restoreFocus);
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
    isInUse: () => isInUse,
    onUse: () => {
      // Without a slot, nothing would say that they went elsewhere.
      isInUse = slot !== null;
    },
  };
}
