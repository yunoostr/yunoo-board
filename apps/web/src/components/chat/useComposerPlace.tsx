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
    const focused = node.contains(document.activeElement) ? document.activeElement : null;
    to.append(node);
    if (!(focused instanceof HTMLElement)) return;
    // A moved node loses the focus. The next frame, once the place it comes to is no longer inert.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) focused.focus({ preventScroll: true });
    });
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
