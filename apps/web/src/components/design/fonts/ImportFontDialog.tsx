import { DESIGN_FONT_LIMITS } from "@yunoo/contracts";
import { T, useGT, Var } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";

import type { ImportedFont } from "./designFonts";
import type { FontProblem } from "./useDesignFontFiles";

const MEGABYTES = DESIGN_FONT_LIMITS.bytes / 1024 / 1024;

/**
 * Asks for a font file. Closed by hand meanwhile, it takes nothing. When it goes with the panel it is
 * in, the font still comes in.
 */
export function ImportFontDialog({
  onAdd,
  onAdded,
  onClose,
}: {
  readonly onAdd: (file: File) => Promise<ImportedFont | FontProblem>;
  readonly onAdded: (font: ImportedFont, fileName: string) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const isGivenUp = useRef(false);
  const isShown = useRef(false);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the font comes in later: this may be gone by then
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);
  const giveUp = () => {
    isGivenUp.current = true;
    onClose();
  };
  const say = (reason: FontProblem) =>
    reason === "too-large"
      ? gt`This font is too large: it can be up to ${{ size: MEGABYTES }} MB.`
      : reason === "design-full"
        ? gt`This design already holds as many files as it can.`
        : reason === "failed"
          ? gt`The font could not be imported. Check your connection, then try again.`
          : gt`This file is not a font that can be read. Choose a TTF, OTF, WOFF or WOFF2 file.`;
  const take = async (file: File) => {
    setIsBusy(true);
    setProblem(null);
    const added = await onAdd(file).catch((): FontProblem => "failed");
    if (isGivenUp.current) return;
    if (typeof added !== "string") return onAdded(added, file.name);
    setIsBusy(false);
    if (isShown.current) return setProblem(say(added));
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`“${{ name: file.name }}” was not added`,
        description: say(added),
      }),
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && giveUp()}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Import a font</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Import only a font you have the right to use: it stays with this design and goes into
              the files you export.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <p className="text-muted-foreground text-sm">
            <T>
              TTF, OTF, WOFF or WOFF2, up to <Var name="size">{MEGABYTES}</Var> MB.
            </T>
          </p>
          {problem === null ? null : (
            <p role="alert" className="mt-3 text-destructive-foreground text-sm">
              {problem}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={giveUp}>
            <T>Cancel</T>
          </Button>
          <Button disabled={isBusy} onClick={() => chooser.current?.click()}>
            {isBusy ? <T>Importing…</T> : <T>Choose a file</T>}
          </Button>
          <input
            ref={chooser}
            type="file"
            className="hidden"
            aria-hidden
            tabIndex={-1}
            accept=".ttf,.otf,.woff,.woff2"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              // The same file can then be chosen again.
              event.currentTarget.value = "";
              if (file !== undefined) void take(file);
            }}
          />
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
