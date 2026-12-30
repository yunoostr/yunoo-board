import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { ScrollArea } from "../ui/scroll-area";
import { StillBotAvatar } from "./BotAvatar";
import { BotLookChoices } from "./BotLookChoices";
import type { BouilleState } from "./Bouille";
import { DraftFace } from "./DraftFace";
import { FaceActions, FaceBesideTeam, FaceMoods } from "./FaceComposer";
import { useEditLook } from "./useEditLook";

/** Recomposes the face of a bot that exists. */
export function EditLookDialog(props: {
  environmentId: EnvironmentId;
  bot: Bot;
  onClose: () => void;
}) {
  const { environmentId, bot, onClose } = props;
  const gt = useGT();
  const { draft, keepsPhoto, hasPhoto, team, choice, saving, canSave, save } = useEditLook(props);
  const [mood, setMood] = useState<BouilleState>("idle");

  const face = (size: number, still: boolean) =>
    keepsPhoto ? (
      <StillBotAvatar
        environmentId={environmentId}
        bot={bot}
        size={size}
        state={still ? "idle" : mood}
      />
    ) : (
      <DraftFace
        draft={draft}
        size={size}
        still={still}
        state={still ? "idle" : mood}
      />
    );

  return (
    // What is on screen while it is saved is what is saved, so it closes only once it is known.
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogPopup className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>{gt`Edit ${{ name: bot.name }}'s look`}</DialogTitle>
          <DialogDescription>
            <T>Only its face changes, not its role, its instructions or its threads.</T>
          </DialogDescription>
        </DialogHeader>
        <form
          className="@container flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            // A portal's submit goes up the React tree, to the page's own form if there is one.
            event.stopPropagation();
            void save();
          }}
        >
          <ScrollArea scrollFade>
            <div className="grid border-t @3xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
              <div className="flex min-w-0 flex-col items-center justify-center gap-4 border-b bg-background px-4 py-6 @3xl:border-e @3xl:border-b-0">
                {face(176, false)}
                <FaceMoods mood={mood} onChange={setMood} />
                <FaceBesideTeam
                  environmentId={environmentId}
                  team={team}
                  name={bot.name}
                  face={face(24, true)}
                />
              </div>
              <BotLookChoices
                look={draft}
                worn={!hasPhoto}
                disabled={saving}
                team={team}
                onChange={choice.wear}
              />
            </div>
          </ScrollArea>
          <FaceActions choice={choice} hasPhoto={hasPhoto} disabled={saving}>
            <DialogClose render={<Button type="button" variant="ghost" disabled={saving} />}>
              <T>Cancel</T>
            </DialogClose>
            <Button type="submit" disabled={!canSave} aria-disabled={saving}>
              <T>Save</T>
            </Button>
          </FaceActions>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
