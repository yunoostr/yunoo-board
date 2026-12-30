import { type ReactNode, use, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  acquireBrowserSurface,
  browserSurfaceElementId,
  useBrowserSurfaceStore,
} from "./browserSurfaceStore";
import { HiddenThreadContext } from "../components/chat/backgroundThread";
import { useAppFrame } from "../components/new-design/appFrameSlots";
import { observeResize } from "../lib/observeResize";

// The webview's fixed layer sits outside the chat sheet, so it rounds the corners it shares with it.
function resolveSlotCornerRadius(element: Element, rect: DOMRect, radius: number): number | string {
  const sheet = element.closest('[data-frame-panel], [data-slot="sidebar-inset"]');
  const sheetRadius = sheet
    ? Number.parseFloat(getComputedStyle(sheet).borderBottomRightRadius)
    : 0;
  if (!sheet || !(sheetRadius > radius)) return radius;
  const frame = sheet.getBoundingClientRect();
  // A panel of the new frame has a border around what it shares its corners with.
  const border = sheet.clientLeft;
  const left = Math.abs(rect.left - frame.left - border) < 1;
  const right = Math.abs(rect.right - frame.right + border) < 1;
  const top = Math.abs(rect.top - frame.top - border) < 1;
  const bottom = Math.abs(rect.bottom - frame.bottom + border) < 1;
  const corner = (shared: boolean) => `${shared ? sheetRadius : radius}px`;
  return [
    corner(top && left),
    corner(top && right),
    corner(bottom && right),
    corner(bottom && left),
  ].join(" ");
}

export function BrowserSurfaceSlot(props: {
  readonly tabId: string;
  readonly visible: boolean;
  readonly cornerRadius?: number;
  readonly zIndex?: number;
  readonly layoutVersion?: string | number;
  readonly className?: string;
  readonly fitSourceContent?: boolean;
  /** Page overlays (find bar, agent cursor) that must paint above the webview. */
  readonly children?: ReactNode;
}) {
  const {
    tabId,
    cornerRadius = 0,
    zIndex = 30,
    layoutVersion,
    className,
    fitSourceContent = false,
    children,
  } = props;
  // The new frame opens Settings and Usage in place of the thread, where the webview's fixed layer
  // would stay on top of them. The current design opens them in a modal over the visible thread.
  const framed = useAppFrame() !== null;
  const threadHidden = use(HiddenThreadContext);
  const visible = props.visible && !(framed && threadHidden);
  const presentationRef = useRef({ visible, cornerRadius, zIndex });
  const updateRef = useRef<(() => void) | null>(null);
  const [lifted, setLifted] = useState<{ zIndex: number; container: Element } | null>(null);
  const liftedRect = useBrowserSurfaceStore((state) =>
    lifted === null ? null : (state.byTabId[tabId]?.rect ?? null),
  );

  // The lease lives as long as this element for one tab, so the ref callback owns it.
  const attachSurface = (element: HTMLDivElement) => {
    let lease = acquireBrowserSurface(tabId, fitSourceContent);
    // The webview lives in a fixed layer outside the slot, so a sheet's stacking context would cover
    // it. Lift it above the sheet, and its overlays with it, since they cannot leave the sheet's context.
    const sheet = element.closest('[data-slot="sheet-viewport"]');
    const minZIndex = sheet ? Number(getComputedStyle(sheet).zIndex) + 1 || 0 : 0;
    if (sheet?.parentElement && minZIndex > 0) {
      setLifted({ zIndex: minZIndex, container: sheet.parentElement });
    }
    const update = () => {
      const rect = element.getBoundingClientRect();
      const presentation = presentationRef.current;
      const zIndex = Math.max(presentation.zIndex, minZIndex);
      const cornerRadius = resolveSlotCornerRadius(element, rect, presentation.cornerRadius);
      const presented = lease.present(
        {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.max(1, Math.round(rect.width)),
          height: Math.max(1, Math.round(rect.height)),
        },
        presentation.visible && rect.width > 0 && rect.height > 0,
        cornerRadius,
        zIndex,
      );
      if (presentation.visible && !presented) {
        lease.release();
        lease = acquireBrowserSurface(tabId, fitSourceContent);
        lease.present(
          {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.max(1, Math.round(rect.width)),
            height: Math.max(1, Math.round(rect.height)),
          },
          rect.width > 0 && rect.height > 0,
          cornerRadius,
          zIndex,
        );
      }
    };
    updateRef.current = update;
    update();
    const observed: Element[] = [element];
    // Inline shells animate without resizing the slot, so observe the shell too.
    const panel = element.closest('[data-preview-panel-mode="inline"]');
    if (panel) observed.push(panel);
    // Sidebar width changes move the slot without changing its size or column offset.
    observed.push(...document.querySelectorAll('[data-slot="sidebar-gap"]'));
    const stopObserving = observeResize(observed, update);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    // A sheet slides in with a transform, which moves the slot without resizing anything.
    sheet?.addEventListener("transitionend", update);
    return () => {
      stopObserving();
      sheet?.removeEventListener("transitionend", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      if (updateRef.current === update) updateRef.current = null;
      lease.release();
    };
  };

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- pushes visibility, radius and stacking to the desktop browser surface after layout
  useLayoutEffect(() => {
    presentationRef.current = { visible, cornerRadius, zIndex };
    updateRef.current?.();
  }, [
    cornerRadius,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A layoutVersion bump means the slot moved without resizing, so it re-presents at the new position.
    layoutVersion,
    visible,
    zIndex,
  ]);

  return (
    <>
      <div
        ref={attachSurface}
        className={className}
        data-browser-surface-slot={tabId}
        // A modal sheet aria-hides the webview's fixed layer, so the slot adopts it in the
        // accessibility tree; the webview cannot move into the sheet without losing its guest.
        aria-owns={lifted !== null && visible ? browserSurfaceElementId(tabId) : undefined}
      />
      {lifted === null
        ? children
        : liftedRect && visible
          ? createPortal(
              // In the sheet's portal and marked as a nested portal, so the dialog keeps treating
              // it as its own content for focus, outside presses and aria-hidden.
              <div
                className="pointer-events-none fixed overflow-hidden"
                style={{
                  left: liftedRect.x,
                  top: liftedRect.y,
                  width: liftedRect.width,
                  height: liftedRect.height,
                  zIndex: Math.max(zIndex, lifted.zIndex) + 1,
                }}
                data-browser-surface-overlay={tabId}
                data-base-ui-portal=""
              >
                {children}
              </div>,
              lifted.container,
            )
          : null}
    </>
  );
}
