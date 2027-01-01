interface KeyHold {
  /** Escape, which then does nothing else: it must not stop the agent behind. */
  readonly onEscape: () => void;
  /** Any other key. It is held back either way. */
  readonly onKey?: ((event: KeyboardEvent) => void) | undefined;
}

const holds: KeyHold[] = [];
let listening = false;

function holdBack(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

function holdKey(event: KeyboardEvent): void {
  const hold = holds.at(-1);
  if (!hold) return;
  event.stopImmediatePropagation();
  // The browser keeps its own shortcuts, such as reloading the page.
  if (!/^F\d+$/.test(event.key) && !event.ctrlKey && !event.metaKey) event.preventDefault();
  if (event.key !== "Escape") hold.onKey?.(event);
  else if (!event.repeat) hold.onEscape();
}

// What a browser shortcut or an input method would still write into the focused field.
function holdInput(event: Event): void {
  if (holds.length > 0) holdBack(event);
}

/** Called before any other key listener starts: on one element, the oldest hears a key first. */
export function startKeyHold(): void {
  if (listening) return;
  listening = true;
  window.addEventListener("keydown", holdKey, true);
  for (const type of ["beforeinput", "paste", "cut"]) {
    window.addEventListener(type, holdInput, true);
  }
}

/**
 * Keeps every key from the page until the returned function is called, for a window that was asked
 * for and is not there to take them yet.
 */
export function holdKeys(hold: KeyHold): () => void {
  startKeyHold();
  holds.push(hold);
  return () => {
    const index = holds.indexOf(hold);
    if (index !== -1) holds.splice(index, 1);
  };
}
