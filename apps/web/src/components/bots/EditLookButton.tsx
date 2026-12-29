import { useAtomValue } from "@effect/atom-react";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { PencilIcon } from "lucide-react";
import { T } from "gt-react";
import { useState } from "react";

import { botEnvironment } from "~/state/bots";
import { Button } from "../ui/button";
import { EditLookDialog } from "./EditLookDialog";

/** "Edit", for a device that may change the bot; the server refuses the others too. */
export function EditLookButton(props: {
  environmentId: EnvironmentId;
  bot: Bot;
  size?: "sm" | "default";
  /** On a narrow screen, only the pencil shows: the bot's name needs the room. */
  iconWhenNarrow?: boolean;
}) {
  const { environmentId, bot, size = "default", iconWhenNarrow = false } = props;
  const [open, setOpen] = useState(false);
  const canEdit = useAtomValue(botEnvironment.setPicture.permissionAtom(environmentId));
  if (!canEdit) return null;
  return (
    <>
      <Button variant="outline" size={size} onClick={() => setOpen(true)}>
        <PencilIcon />
        <span className={iconWhenNarrow ? "max-sm:sr-only" : undefined}>
          <T>Edit</T>
        </span>
      </Button>
      {open ? (
        <EditLookDialog environmentId={environmentId} bot={bot} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
