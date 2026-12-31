import { useAtomValue } from "@effect/atom-react";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { PencilIcon } from "~/icons";
import { T } from "gt-react";
import { useState } from "react";

import { botEnvironment } from "~/state/bots";
import { Button } from "../ui/button";
import { EditLookDialog } from "./EditLookDialog";

/** "Edit", for a device that may change the bot; the server refuses the others too. */
export function EditLookButton(props: { environmentId: EnvironmentId; bot: Bot }) {
  const { environmentId, bot } = props;
  const [open, setOpen] = useState(false);
  const canEdit = useAtomValue(botEnvironment.setPicture.permissionAtom(environmentId));
  if (!canEdit) return null;
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <PencilIcon />
        <T>Edit</T>
      </Button>
      {open ? (
        <EditLookDialog environmentId={environmentId} bot={bot} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
