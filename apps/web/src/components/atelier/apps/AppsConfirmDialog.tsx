import { T } from "gt-react";
import { type ReactNode, useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../ui/alert-dialog";
import { Button } from "../../ui/button";

/** Asks before something that touches every bot; it stays open to say what went wrong. */
export function AppsConfirmDialog(props: {
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly children?: ReactNode;
  readonly action: ReactNode;
  readonly destructive?: boolean;
  /** Null once it is done; otherwise what to say. */
  readonly onConfirm: () => Promise<string | null>;
  readonly onClose: () => void;
}) {
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const confirm = async () => {
    setRunning(true);
    setNotice(null);
    const problem = await props.onConfirm();
    setRunning(false);
    if (problem === null) props.onClose();
    else setNotice(problem);
  };
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !running) props.onClose();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{props.title}</AlertDialogTitle>
          <AlertDialogDescription>{props.description}</AlertDialogDescription>
          {props.children}
          {notice === null ? null : (
            <p role="alert" className="text-sm text-destructive-foreground">
              {notice}
            </p>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={running} />}>
            {notice === null ? <T>Cancel</T> : <T>Close</T>}
          </AlertDialogClose>
          <Button
            variant={props.destructive === true ? "destructive" : "default"}
            disabled={running}
            onClick={() => void confirm()}
          >
            {props.action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
