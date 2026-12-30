import { useState } from "react";

import type { DesignTree } from "../designTree";

export interface OpenLayers {
  readonly open: ReadonlySet<string>;
  readonly onOpen: (id: string, isOpen: boolean) => void;
  /** Another one each time something else is selected, or the selection goes elsewhere. */
  readonly shown: string | null;
}

/** Which layers show what they hold. What gets selected, on the canvas too, always has its row. */
export function useOpenLayers(tree: DesignTree | null, selectedId: string | null): OpenLayers {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState<string | null>(null);
  /** From the selected layer to what the page itself holds. */
  const path: Array<string> = [];
  for (let at = selectedId; at !== null;) {
    const element = tree?.nodes.get(at)?.element;
    if (element !== undefined) path.push(element.id);
    at = element?.parentId ?? null;
  }
  const next = path.length === 0 ? null : path.join(" ");
  if (next !== shown) {
    setShown(next);
    const holders = path.slice(1);
    if (holders.some((id) => !open.has(id))) setOpen(new Set([...open, ...holders]));
  }
  return {
    open,
    shown,
    onOpen: (id, isOpen) =>
      setOpen((known) => {
        const changed = new Set(known);
        if (isOpen) changed.add(id);
        else changed.delete(id);
        return changed;
      }),
  };
}
