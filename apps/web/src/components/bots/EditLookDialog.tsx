import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  type Bot,
  BotError,
  type BotSetPictureInput,
  EnvironmentAuthorizationError,
  type EnvironmentId,
  YUNOO_COLORS,
} from "@yunoo/contracts";
import { type BotLook, botLookOf, botPictureOf, changeBotLook } from "@yunoo/shared/botLook";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { botEnvironment, useEnvironmentBots } from "~/state/bots";
import { useAtomCommand } from "~/state/use-atom-command";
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
import { useFaceChoice } from "./useFaceChoice";

/** The server's own refusal: it leaves the bot as it was. A lost connection does not tell. */
const isRefusal = Schema.is(Schema.Union([BotError, EnvironmentAuthorizationError]));

/** What a bot with a photo is drawn from when a person takes the photo off: no look is kept. */
const PLAIN_LOOK: BotLook = { shape: "round", color: YUNOO_COLORS[0], accessory: "none" };

/**
 * Recomposes the face of a bot that exists. Only what the person picks is held here, over the bot
 * as it is now: what another device changes meanwhile shows, and stays when it was not picked over.
 */
export function EditLookDialog(props: {
  environmentId: EnvironmentId;
  bot: Bot;
  onClose: () => void;
}) {
  const { environmentId, bot, onClose } = props;
  const { picture } = bot;
  const gt = useGT();
  const m = useMessages();
  const { entries } = useEnvironmentBots();
  const setPicture = useAtomCommand(botEnvironment.setPicture, { reportFailure: false });
  const [opened] = useState(() => (picture.kind === "yunoo" ? botLookOf(picture) : PLAIN_LOOK));
  const current = picture.kind === "yunoo" ? botLookOf(picture) : opened;
  const [picked, setPicked] = useState<Partial<BotLook>>({});
  // Undefined until the person imports a photo, or null once they choose a drawn face.
  const [photo, setPhoto] = useState<string | null>();
  const [mood, setMood] = useState<BouilleState>("idle");
  const [saving, setSaving] = useState(false);
  // Two clicks can arrive before the render that `saving` causes.
  const running = useRef(false);

  const look: BotLook = { ...current, ...picked };
  const keepsPhoto = picture.kind === "image" && photo === undefined;
  const hasPhoto = keepsPhoto || typeof photo === "string";
  const team = entries.flatMap((entry) =>
    entry.environmentId === environmentId && entry.bot.id !== bot.id ? [entry.bot] : [],
  );
  const choice = useFaceChoice({
    look,
    team,
    onChange: ({ photo: nextPhoto, ...part }) => {
      setPicked((before) => ({ ...before, ...part }));
      setPhoto(nextPhoto);
    },
  });

  const changed: Partial<BotLook> = {
    ...(look.shape === current.shape ? {} : { shape: look.shape }),
    ...(look.color === current.color ? {} : { color: look.color }),
    ...(look.accessory === current.accessory ? {} : { accessory: look.accessory }),
  };
  /** What to save, or null while the face is the one the bot has. */
  const next: BotSetPictureInput["picture"] | null = keepsPhoto
    ? null
    : typeof photo === "string"
      ? { kind: "image", dataUrl: photo }
      : picture.kind === "image"
        ? { ...botPictureOf(look), look }
        : Object.keys(changed).length === 0
          ? null
          : changeBotLook(picture, changed);

  const save = async () => {
    if (next === null || running.current) return;
    running.current = true;
    setSaving(true);
    choice.setError(null);
    const result = await setPicture({ environmentId, input: { id: bot.id, picture: next } });
    if (result._tag === "Success") {
      onClose();
      return;
    }
    running.current = false;
    setSaving(false);
    const failure = squashAtomCommandFailure(result);
    choice.setError(
      isRefusal(failure)
        ? gt`Could not save. Nothing changed.`
        : (thrownErrorMessage(failure, m) ?? gt`Could not save.`),
    );
  };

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
        draft={{ ...look, photo: photo ?? null }}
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
                look={look}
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
            <Button type="submit" disabled={next === null || choice.reading} aria-disabled={saving}>
              <T>Save</T>
            </Button>
          </FaceActions>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
