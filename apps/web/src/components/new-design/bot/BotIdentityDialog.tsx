import type { Bot } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { useId, useState } from "react";

import { BotFieldError, type BotSave } from "../../settings/BotFieldError";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Input } from "../../ui/input";
import { Label } from "../../ui/label";

/** A bot's name and its role, in the person's own words. It stays open until the server has them. */
export function BotIdentityDialog(props: {
  readonly bot: Pick<Bot, "name" | "role">;
  readonly save: BotSave;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const [name, setName] = useState(props.bot.name);
  const [role, setRole] = useState(props.bot.role);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (pending || name.trim() === "") return;
    setPending(true);
    setError(null);
    const failure = await props.save({ name: name.trim(), role: role.trim() });
    setPending(false);
    if (failure === null) props.onClose();
    else setError(failure);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && props.onClose()}>
      <DialogPopup>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{gt`Name and role`}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-name`}>{gt`Name`}</Label>
                <Input
                  id={`${id}-name`}
                  autoFocus
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-role`}>{gt`Role`}</Label>
                <Input
                  id={`${id}-role`}
                  value={role}
                  onChange={(event) => setRole(event.target.value)}
                />
              </div>
              <BotFieldError message={error} />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={props.onClose}>
              {gt`Cancel`}
            </Button>
            <Button type="submit" disabled={pending || name.trim() === ""}>
              {gt`Save`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
