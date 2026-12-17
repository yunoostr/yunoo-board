import { T, useGT } from "gt-react";
import { useId, useState } from "react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

/** Asks for the name of a bot group, to create one or to rename one. */
export function BotGroupNameDialog(props: {
  /** Null keeps the dialog closed. */
  readonly open: { readonly title: string; readonly name: string } | null;
  readonly onSubmit: (name: string) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const inputId = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const name = (typed ?? props.open?.name ?? "").trim();
  const close = () => {
    setTyped(null);
    props.onClose();
  };
  return (
    <Dialog open={props.open !== null} onOpenChange={(open) => (open ? undefined : close())}>
      <DialogPopup>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (name === "") return;
            props.onSubmit(name);
            close();
          }}
        >
          <DialogHeader>
            <DialogTitle>{props.open?.title}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-2">
              <Label htmlFor={inputId}>
                <T>Group name</T>
              </Label>
              <Input
                id={inputId}
                autoFocus
                value={typed ?? props.open?.name ?? ""}
                maxLength={64}
                placeholder={gt`e.g. Engineering`}
                onChange={(event) => setTyped(event.target.value)}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" type="button" onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={name === ""}>
              <T>Save</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
