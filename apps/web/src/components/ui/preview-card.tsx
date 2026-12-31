import { PreviewCard as PreviewCardPrimitive } from "@base-ui/react/preview-card";
import {
  createContext,
  use,
  useEffect,
  useId,
  useState,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";

import { usePortalContainer } from "./portal-container";
import { withTriggerHandlers } from "./trigger-handlers";

/** When any hover card opens and closes, in milliseconds. */
export const PREVIEW_CARD_TIMING = {
  /** The pointer rests this long on a trigger before its card opens. */
  open: 300,
  /** From one card to the next, or right after one closed. */
  openNext: 40,
  /** How long "right after" lasts. */
  warm: 300,
  /** Time to come back, or to reach the card itself. */
  close: 180,
} as const;

/** The same timing for a card that a `TooltipTrigger` opens. */
export const HOVER_CARD_TRIGGER_DELAYS = {
  delay: PREVIEW_CARD_TIMING.open,
  closeDelay: PREVIEW_CARD_TIMING.close,
} as const;

/**
 * How any hover card appears and goes: it grows out of its trigger and leaves faster. With reduced
 * motion it only fades. `data-swap` marks one that takes another's place, which does not grow.
 */
export const PREVIEW_CARD_MOTION_CLASS_NAME =
  "transition-[opacity,scale] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] starting:scale-95 starting:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 data-swap:starting:scale-100 data-swap:duration-90 data-ending-style:scale-97 data-ending-style:opacity-0 data-ending-style:duration-120 motion-reduce:starting:scale-100 motion-reduce:data-starting-style:scale-100 motion-reduce:data-ending-style:scale-100";

interface OpenableCard {
  /** The `PreviewCard` it belongs to. */
  readonly id: string;
  readonly anchor: HTMLElement;
  /** `swap`: it takes another card's place or comes from the keyboard, so it does not grow. */
  readonly show: (swap: boolean) => void;
  readonly hide: () => void;
}

/** The pointer is on its way from a trigger up, or down, to its card. */
function isBetween(
  anchorElement: HTMLElement,
  popupElement: HTMLElement,
  event: { clientX: number; clientY: number },
) {
  const popup = popupElement.getBoundingClientRect();
  const anchor = anchorElement.getBoundingClientRect();
  const { clientX: x, clientY: y } = event;
  if (x < popup.left || x > popup.right) return false;
  return popup.bottom <= anchor.top
    ? y >= popup.bottom - 1 && y <= anchor.top + 1
    : y >= anchor.bottom - 1 && y <= popup.top + 1;
}

/** One card at a time, across every trigger of the app. */
function createPreviewCards() {
  let current: OpenableCard | null = null;
  const popups = new Map<string, HTMLElement>();
  let closedAt = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The card the timer opens, if it opens one. */
  let waiting: string | null = null;
  /** The trigger whose card the keyboard opened. */
  let focused: HTMLElement | null = null;
  const later = (run: () => void, delay: number) => {
    clearTimeout(timer);
    waiting = null;
    timer = setTimeout(run, delay);
  };
  const close = () => {
    clearTimeout(timer);
    if (current === null) return;
    current.hide();
    current = null;
    closedAt = performance.now();
  };
  const open = (card: OpenableCard, swap: boolean) => {
    clearTimeout(timer);
    focused = null;
    if (current?.anchor === card.anchor) return;
    current?.hide();
    current = card;
    card.show(swap);
  };
  return {
    enter(card: OpenableCard, event: PointerEvent<HTMLElement>) {
      if (current?.anchor === card.anchor) {
        clearTimeout(timer);
        focused = null;
        return;
      }
      // Another trigger crossed on the way to the open card does not take its place, unless the
      // pointer stays on it.
      const popup = current === null ? undefined : popups.get(current.id);
      if (current !== null && popup !== undefined && isBetween(current.anchor, popup, event)) {
        later(() => open(card, true), PREVIEW_CARD_TIMING.close);
        waiting = card.id;
        return;
      }
      const warm = current !== null || performance.now() - closedAt < PREVIEW_CARD_TIMING.warm;
      later(() => open(card, warm), warm ? PREVIEW_CARD_TIMING.openNext : PREVIEW_CARD_TIMING.open);
      waiting = card.id;
    },
    leave() {
      if (current === null) clearTimeout(timer);
      else later(close, PREVIEW_CARD_TIMING.close);
    },
    focus(card: OpenableCard) {
      open(card, true);
      focused = card.anchor;
    },
    /** Only the card the keyboard opened goes with the focus, unless the pointer took it over. */
    blur(anchor: HTMLElement) {
      if (focused === anchor && current?.anchor === anchor) {
        later(close, PREVIEW_CARD_TIMING.close);
      }
    },
    press(card: OpenableCard) {
      open(card, true);
    },
    hold() {
      clearTimeout(timer);
      focused = null;
    },
    /** A press, Escape or a scroll: closed now, and the next card waits its full delay. */
    dismiss() {
      close();
      closedAt = Number.NEGATIVE_INFINITY;
    },
    /** A removed trigger fires no leave event. */
    release(id: string) {
      if (current?.id === id) close();
      if (waiting === id) clearTimeout(timer);
    },
    popup(id: string, element: HTMLElement | null) {
      if (element === null) popups.delete(id);
      else popups.set(id, element);
    },
    holds: (id: string, target: EventTarget | null) =>
      target instanceof Node && popups.get(id)?.contains(target) === true,
  };
}

const previewCards = createPreviewCards();

/**
 * What the cards inside it do: `press`, a click on a trigger opens its card too, instead of what the
 * trigger leads to; `none`, triggers without a card.
 */
export const PreviewCardMode = createContext<"hover" | "press" | "none">("hover");

/** A plain click of a pointer. A key press or a card's own button is not one: they go on. */
export const isPlainPress = (event: MouseEvent<HTMLElement>) =>
  event.detail > 0 &&
  event.button === 0 &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey;

const PreviewCardAnchorContext = createContext<HTMLElement | null>(null);

/** For a card's own buttons: presses its trigger, so the card opens what a click opens. */
export function usePreviewCardActions() {
  const anchor = use(PreviewCardAnchorContext);
  return {
    dismiss: () => previewCards.dismiss(),
    openTrigger: () => {
      previewCards.dismiss();
      anchor?.click();
    },
  };
}

/**
 * A card shown while the pointer rests on `trigger`, or the keyboard focuses it. Until then it
 * costs its trigger a few handlers: nothing of the card is mounted, so a message can hold hundreds.
 */
export function PreviewCard({
  trigger,
  children,
  align = "start",
  side = "top",
  sideOffset = 6,
}: {
  trigger: ReactElement;
  /** Its content sets its own width and margins. */
  children: ReactNode;
  align?: PreviewCardPrimitive.Positioner.Props["align"];
  side?: PreviewCardPrimitive.Positioner.Props["side"];
  sideOffset?: number;
}) {
  const [card, setCard] = useState<{
    readonly anchor: HTMLElement;
    readonly open: boolean;
    readonly swap: boolean;
  } | null>(null);
  const mode = use(PreviewCardMode);
  const id = useId();
  const container = usePortalContainer();
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a removed trigger fires no pointerleave, so it must cancel or close its own card
  useEffect(() => () => previewCards.release(id), [id]);
  const openable = (anchor: HTMLElement): OpenableCard => ({
    id,
    anchor,
    show: (swap) => setCard({ anchor, open: true, swap }),
    hide: () => setCard((shown) => (shown === null ? null : { ...shown, open: false })),
  });
  const handled = withTriggerHandlers(trigger, {
    // Touch never opens it: a tap follows the link.
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "touch") previewCards.enter(openable(event.currentTarget), event);
    },
    onPointerLeave: () => previewCards.leave(),
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (event.currentTarget.matches(":focus-visible")) {
        previewCards.focus(openable(event.currentTarget));
      }
    },
    onBlur: (event: FocusEvent<HTMLElement>) => previewCards.blur(event.currentTarget),
    onPointerDown: () => previewCards.dismiss(),
    ...(mode === "press"
      ? {
          onClick: (event: MouseEvent<HTMLElement>) => {
            if (!isPlainPress(event)) return;
            event.preventDefault();
            previewCards.press(openable(event.currentTarget));
          },
        }
      : {}),
  });
  if (mode === "none") return trigger;
  return (
    <>
      {handled}
      {card === null ? null : (
        <PreviewCardPrimitive.Root
          open={card.open}
          onOpenChange={(open) => {
            if (!open) previewCards.dismiss();
          }}
          onOpenChangeComplete={(open) => {
            if (!open) setCard((shown) => (shown?.open === false ? null : shown));
          }}
        >
          <PreviewCardPrimitive.Portal container={container}>
            <PreviewCardPrimitive.Positioner
              align={align}
              anchor={card.anchor}
              className="z-[140] max-w-(--available-width) data-anchor-hidden:pointer-events-none data-anchor-hidden:opacity-0"
              data-slot="preview-card-positioner"
              side={side}
              sideOffset={sideOffset}
            >
              <PreviewCardPrimitive.Popup
                ref={(element) => previewCards.popup(id, element)}
                className={`max-w-(--available-width) origin-(--transform-origin) rounded-xl border bg-popover text-popover-foreground shadow-lg outline-none ${PREVIEW_CARD_MOTION_CLASS_NAME}`}
                data-slot="preview-card-popup"
                data-swap={card.swap ? "" : undefined}
                onPointerEnter={() => previewCards.hold()}
                onPointerLeave={() => previewCards.leave()}
              >
                <PreviewCardAnchorContext value={card.anchor}>{children}</PreviewCardAnchorContext>
              </PreviewCardPrimitive.Popup>
            </PreviewCardPrimitive.Positioner>
          </PreviewCardPrimitive.Portal>
          <PreviewCardWheelDismiss open={card.open} id={id} />
        </PreviewCardPrimitive.Root>
      )}
    </>
  );
}

/** Scrolling moves the trigger from under the pointer; a reply that grows by itself does not close it. */
function PreviewCardWheelDismiss({ open, id }: { open: boolean; id: string }) {
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- listens to the wheel anywhere in the window while the card is open
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: WheelEvent) => {
      if (!previewCards.holds(id, event.target)) previewCards.dismiss();
    };
    window.addEventListener("wheel", dismiss, { capture: true, passive: true });
    return () => window.removeEventListener("wheel", dismiss, { capture: true });
  }, [open, id]);
  return null;
}
