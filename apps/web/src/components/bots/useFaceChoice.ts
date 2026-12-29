import type { Bot } from "@yunoo/contracts";
import { type BotLook, botLookOf } from "@yunoo/shared/botLook";
import { useGT } from "gt-react";
import { useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { useAccessoryNames } from "./accessoryNames";
import { readBotPhoto } from "./botPhoto";
import { useColorNames, useShapeNames } from "./lookNames";
import { randomBotLook } from "./randomBotLook";

/** What a person changes of a face: parts of its look, or the photo worn over it. */
type FaceChange = Partial<BotLook> & { readonly photo: string | null };

/** The ways to change a face being composed, for a new bot as for one that exists. */
export function useFaceChoice(props: {
  look: BotLook;
  team: ReadonlyArray<Pick<Bot, "picture">>;
  onChange: (change: FaceChange) => void;
}) {
  const { look, team, onChange } = props;
  const gt = useGT();
  const accessoryNames = useAccessoryNames();
  const shapeNames = useShapeNames();
  const colorNames = useColorNames();
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [reading, setReading] = useState(false);
  // Goes up when another face is chosen or the page closes: a photo still being read is then dropped.
  const choice = useRef(0);

  // One identity for good: the "New bot" page starts over when an effect that names it runs again.
  const dropReading = useStableCallback(() => {
    choice.current += 1;
    setReading(false);
  });

  /** A look replaces the photo. */
  const wear = (part: Partial<BotLook>) => {
    dropReading();
    setError(null);
    onChange({ ...part, photo: null });
  };

  const shuffle = () => {
    const next = randomBotLook(
      look,
      team.flatMap(({ picture }) => (picture.kind === "yunoo" ? [botLookOf(picture).color] : [])),
    );
    wear(next);
    setAnnouncement(
      [shapeNames[next.shape], colorNames[next.color], accessoryNames[next.accessory]].join(", "),
    );
  };

  const importPhoto = async (file: File | undefined) => {
    if (file === undefined) return;
    dropReading();
    const mine = choice.current;
    setError(null);
    setReading(true);
    const photo = await readBotPhoto(file);
    if (mine !== choice.current) return;
    setReading(false);
    if (photo.kind === "too-large") setError(gt`The picture is larger than 2 MB.`);
    else if (photo.kind === "unreadable")
      setError(gt`This file can't be read as a picture. Pick a PNG, JPEG or WebP image.`);
    else {
      onChange({ photo: photo.dataUrl });
      setAnnouncement(gt`Photo imported`);
    }
  };

  return { wear, shuffle, importPhoto, dropReading, reading, error, setError, announcement };
}
