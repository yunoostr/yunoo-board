import { T, useGT } from "gt-react";
import type { ReactNode } from "react";

import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { toastManager } from "../../ui/toast";

export const UNSENT_LINK_CLASS =
  "cursor-pointer rounded-sm text-nd-text-muted underline decoration-nd-line-selected underline-offset-3 outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** What was typed as an answer and did not leave: it stays until the person is done with it. */
export function UnsentText({
  text,
  children,
  onErase,
}: {
  /** Empty when only files are left. */
  readonly text: string;
  /** The files that did not leave either. */
  readonly children?: ReactNode;
  readonly onErase: () => void;
}) {
  const gt = useGT();
  const copy = async () => {
    try {
      await writeTextToClipboard(text);
      toastManager.add({ type: "success", title: gt`Text copied` });
    } catch {
      toastManager.add({ type: "error", title: gt`The text could not be copied` });
    }
  };
  return (
    <div className="text-nd-body leading-5 text-nd-text-muted" data-unsent-answer="">
      <p>{text === "" ? <T>Your files did not leave:</T> : <T>Your text did not leave:</T>}</p>
      {text === "" ? null : (
        <p
          dir="auto"
          className="max-h-40 overflow-y-auto text-nd-text whitespace-pre-wrap select-text wrap-anywhere"
        >
          {text}
        </p>
      )}
      {children}
      <p className="mt-0.5 flex gap-3.5">
        {text === "" ? null : (
          <button type="button" className={UNSENT_LINK_CLASS} onClick={() => void copy()}>
            <T context="button, copies a text">Copy</T>
          </button>
        )}
        <button type="button" className={UNSENT_LINK_CLASS} onClick={onErase}>
          <T context="button, erases a text that was kept">Erase</T>
        </button>
      </p>
    </div>
  );
}
