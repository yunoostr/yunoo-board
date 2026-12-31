import {
  cloneElement,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";

/** What a popup without its own trigger element listens to on the control that opens it. */
export interface PopupTriggerHandlers {
  onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
}

type Handlers = Partial<Record<keyof PopupTriggerHandlers, (event: never) => void>>;

/** The element's own handlers run first, then the popup's. */
export function withTriggerHandlers<Props>(
  element: ReactElement<Props>,
  handlers: PopupTriggerHandlers,
  children?: ReactNode,
): ReactElement {
  const own = element.props as Handlers;
  const merged: Record<string, (event: never) => void> = {};
  for (const key of Object.keys(handlers) as Array<keyof PopupTriggerHandlers>) {
    const popup = handlers[key] as (event: never) => void;
    const mine = own[key];
    merged[key] = mine
      ? (event) => {
          mine(event);
          popup(event);
        }
      : popup;
  }
  return children === undefined
    ? cloneElement(element, merged as Partial<Props>)
    : cloneElement(element, merged as Partial<Props>, children);
}
