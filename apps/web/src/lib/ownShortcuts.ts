import { isEditableFocused } from "./editableFocus";

/**
 * Whether a key belongs to the part of the app it was pressed in. Such a part lists the shortcuts it
 * has for itself, as `mod+d`, in `data-own-shortcuts`. A text field in it has none of them.
 */
export function ownsShortcut(event: KeyboardEvent): boolean {
  const { target } = event;
  if (!(target instanceof Element) || isEditableFocused(target)) return false;
  const own = target.closest("[data-own-shortcuts]")?.getAttribute("data-own-shortcuts");
  if (own === null || own === undefined) return false;
  const pressed = [
    ...(event.ctrlKey || event.metaKey ? ["mod"] : []),
    ...(event.altKey ? ["alt"] : []),
    ...(event.shiftKey ? ["shift"] : []),
    event.key.toLowerCase(),
  ].join("+");
  return own.split(" ").includes(pressed);
}
