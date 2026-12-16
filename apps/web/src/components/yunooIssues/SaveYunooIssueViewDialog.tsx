import type { EnvironmentId, YunooIssueDisplay, YunooIssueFilters } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";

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
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

export function SaveYunooIssueViewDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Where the view can be kept, the default first. A view shows the issues of its environment only. */
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly onSaved: (environmentId: EnvironmentId) => void;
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
  const id = useId();
  const save = useAtomCommand(yunooIssueEnvironment.saveView);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [chosen, setChosen] = useState(props.environments[0]?.environmentId ?? null);
  const labels = Object.fromEntries(
    props.environments.map((entry) => [entry.environmentId, entry.label]),
  );
  return (
    <DialogPopup>
      <form
        className="flex min-h-0 flex-col"
        onSubmit={async (event) => {
          event.preventDefault();
          if (name.trim() === "" || pending || chosen === null) return;
          setPending(true);
          const result = await save({
            environmentId: chosen,
            input: { name: name.trim(), filters: props.filters, display: props.display },
          });
          setPending(false);
          if (result._tag === "Success") {
            props.onSaved(chosen);
            props.onOpenChange(false);
          }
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
          <div className="flex flex-col gap-4">
            <Input
              autoFocus
              required
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={gt`View name`}
              aria-label={gt`View name`}
            />
            {props.environments.length > 1 ? (
              <Label className="flex min-w-0 flex-col items-stretch" htmlFor={`${id}-environment`}>
                <T>Environment</T>
                <Select
                  value={chosen}
                  items={labels}
                  onValueChange={(value) => {
                    const next = props.environments.find((entry) => entry.environmentId === value);
                    if (next !== undefined) setChosen(next.environmentId);
                  }}
                >
                  <SelectTrigger id={`${id}-environment`} className="min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {props.environments.map((entry) => (
                      <SelectItem key={entry.environmentId} value={entry.environmentId}>
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </Label>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" disabled={name.trim() === "" || pending || chosen === null}>
            <T>Save view</T>
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
