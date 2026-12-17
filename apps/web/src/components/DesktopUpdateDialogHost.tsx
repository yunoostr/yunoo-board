import { part, plural, T, useGT } from "gt-react";
import { useState } from "react";

import {
  closeDesktopUpdateDialog,
  confirmDesktopUpdateRestart,
  useDesktopUpdateDialog,
  type DesktopUpdateDialog,
} from "../desktopUpdate";
import { readLocalApi } from "../localApi";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import ChatMarkdown from "./ChatMarkdown";

type WhatsNewDialog = Extract<DesktopUpdateDialog, { kind: "whats-new" }>;
type RestartDialog = Extract<DesktopUpdateDialog, { kind: "restart" }>;

function WhatsNewContent({ target: { version, releaseNotes, releaseUrl } }: WhatsNewDialog) {
  const gt = useGT();
  return (
    <>
      <DialogHeader>
        <DialogTitle>{gt`What's new in Yunoo ${{ version }}`}</DialogTitle>
      </DialogHeader>
      {releaseNotes === null ? null : (
        <DialogPanel>
          <ChatMarkdown text={releaseNotes} cwd={undefined} />
        </DialogPanel>
      )}
      <DialogFooter>
        <Button
          variant="outline"
          onClick={() => {
            void readLocalApi()
              ?.shell.openExternal(releaseUrl)
              .catch(() => undefined);
          }}
        >
          <T>View on GitHub</T>
        </Button>
      </DialogFooter>
    </>
  );
}

function RestartContent({ version, turns }: RestartDialog) {
  const gt = useGT();
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>
          <T>Restart now?</T>
        </AlertDialogTitle>
        <AlertDialogDescription>
          {gt`${plural(
            { count: turns },
            {
              one: part`${{ count: turns }} agent turn is running. It stops now and resumes after the update.`,
              other: part`${{ count: turns }} agent turns are running. They stop now and resume after the update.`,
            },
          )}`}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogClose render={<Button variant="outline" />}>
          <T>Cancel</T>
        </AlertDialogClose>
        <Button onClick={() => void confirmDesktopUpdateRestart(version)}>
          <T>Restart</T>
        </Button>
      </AlertDialogFooter>
    </>
  );
}

export function DesktopUpdateDialogHost() {
  const dialog = useDesktopUpdateDialog();
  // The popup keeps the last request on screen while it animates out.
  const [shown, setShown] = useState(dialog);
  if (dialog !== null && dialog !== shown) setShown(dialog);
  const onOpenChange = (open: boolean) => {
    if (!open) closeDesktopUpdateDialog();
  };
  return (
    <>
      <Dialog open={dialog?.kind === "whats-new"} onOpenChange={onOpenChange}>
        <DialogPopup>
          {shown?.kind === "whats-new" ? <WhatsNewContent {...shown} /> : null}
        </DialogPopup>
      </Dialog>
      <AlertDialog open={dialog?.kind === "restart"} onOpenChange={onOpenChange}>
        <AlertDialogPopup>
          {shown?.kind === "restart" ? <RestartContent {...shown} /> : null}
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
