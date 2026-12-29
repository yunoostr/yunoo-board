import { T } from "gt-react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

/** What protection does and, as much, what it doesn't. */
export function LimitsDialog(props: { readonly onClose: () => void }) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle className="pe-8">
            <T>What protection covers</T>
          </DialogTitle>
          <DialogDescription className="text-base sm:text-sm">
            <T>
              Your bots work under a hidden account of the computer. They can’t open your files or
              Yunoo’s, and use your apps only with what you give them, even in Full access.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="text-base sm:text-sm">
          <section>
            <h3 className="font-medium">
              <T>What it does not cover</T>
            </h3>
            <ul className="mt-2 list-disc space-y-2 ps-5 text-muted-foreground">
              <li>
                <T>
                  It separates your bots from you, not from each other. They share one account, and
                  one connection for each of Claude, Codex and GitHub: a bot can read the threads of
                  the others.
                </T>
              </li>
              <li>
                <T>
                  The history only shows what goes through Yunoo. What a bot does another way, such
                  as with GitHub in its terminal, is not in it.
                </T>
              </li>
              <li>
                <T>Your threads without a bot stay under your own account.</T>
              </li>
              <li>
                <T>It only works on Linux for now.</T>
              </li>
            </ul>
          </section>
        </DialogPanel>
        <DialogFooter variant="bare" className="pb-6">
          <DialogClose render={<Button variant="outline" />}>
            <T context="button, closes the dialog">Close</T>
          </DialogClose>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
