import type { EnvironmentId, YunooIssueDisplay, YunooIssueFilters } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useAtomCommand } from "~/state/use-atom-command";
import { yunooIssueEnvironment } from "~/state/yunooIssues";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";

export function SaveYunooIssueViewDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly filters: YunooIssueFilters;
  readonly display: YunooIssueDisplay;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? <SaveForm {...props} /> : null}
    </Dialog>
  );
}

function SaveForm(props: Parameters<typeof SaveYunooIssueViewDialog>[0]) {
  const gt = useGT();
  const save = useAtomCommand(yunooIssueEnvironment.saveView);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  return (
    <DialogPopup>
      <form
        className="flex min-h-0 flex-col"
        onSubmit={async (event) => {
          event.preventDefault();
          if (name.trim() === "" || pending) return;
          setPending(true);
          const result = await save({
            environmentId: props.environmentId,
            input: { name: name.trim(), filters: props.filters, display: props.display },
          });
          setPending(false);
          if (result._tag === "Success") props.onOpenChange(false);
        }}
      >
        <DialogHeader>
          <DialogTitle>
            <T>Save as view</T>
          </DialogTitle>
          <DialogDescription>
            <T>The view keeps the filters and the display, and shows with the default views.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Input
            autoFocus
            required
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={gt`View name`}
            aria-label={gt`View name`}
          />
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" disabled={name.trim() === "" || pending}>
            <T>Save view</T>
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
