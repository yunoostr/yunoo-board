import { useGT } from "gt-react";
import { use, useLayoutEffect, useRef } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";

import type { CopiedDesign } from "../designClipboard";
import { DesignFontFilesContext } from "./useDesignFontFiles";

/** Puts a copy down, once the imported fonts it is written with are kept beside this design too. */
export function usePasteWithFonts(putDown: (copied: CopiedDesign) => void) {
  const gt = useGT();
  const files = use(DesignFontFilesContext);
  const now = useRef(putDown);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a copy that waited goes in the drawing as it is by then
  useLayoutEffect(() => {
    now.current = putDown;
  });
  return (copied: CopiedDesign) => {
    const bringing = files?.bring(copied) ?? null;
    if (bringing === null) return putDown(copied);
    void bringing.then((problem) => {
      if (problem === null) return now.current(copied);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`This copy could not be pasted`,
          description:
            problem === "failed"
              ? gt`Its fonts could not be read. Check your connection, then copy it again.`
              : gt`Its fonts are on another server. Import them into this design first.`,
        }),
      );
    });
  };
}
