import { useState } from "react";

import { observeResize } from "~/lib/observeResize";

/** Whether a box that scrolls holds more than it shows: it then says so. */
export function useClipped() {
  const [clipped, setClipped] = useState(false);
  const ref = (box: HTMLElement | null) => {
    if (box === null) return undefined;
    const measure = () => setClipped(box.scrollHeight > box.clientHeight + 1);
    measure();
    // What it holds can grow while the box itself stays at its tallest.
    const content = box.firstElementChild;
    return observeResize(content === null ? [box] : [box, content], measure);
  };
  return { clipped, ref };
}
