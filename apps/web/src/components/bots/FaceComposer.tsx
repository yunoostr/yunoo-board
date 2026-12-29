import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { type ReactNode, useId, useRef } from "react";

import { Button } from "../ui/button";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { StillBotAvatar } from "./BotAvatar";
import { BOT_PHOTO_TYPES } from "./botPhoto";
import { BOUILLE_STATES, type BouilleState } from "./Bouille";
import type { useFaceChoice } from "./useFaceChoice";

/** Shows the previewed face in another mood; nothing of it is saved. */
export function FaceMoods(props: { mood: BouilleState; onChange: (mood: BouilleState) => void }) {
  const gt = useGT();
  const names: Record<BouilleState, string> = {
    idle: gt({ context: "mood of a bot" })`Idle`,
    working: gt({ context: "mood of a bot" })`Working`,
    waiting: gt({ context: "mood of a bot" })`Waiting`,
    done: gt({ context: "mood of a bot" })`Done`,
    error: gt({ context: "mood of a bot" })`Error`,
  };
  return (
    <ToggleGroup
      aria-label={gt`See its moods`}
      value={[props.mood]}
      onValueChange={(next) => {
        const picked = BOUILLE_STATES.find((state) => state === next[0]);
        if (picked !== undefined) props.onChange(picked);
      }}
      className="max-w-full flex-wrap justify-center"
    >
      {BOUILLE_STATES.map((state) => (
        <ToggleGroupItem key={state} value={state}>
          {names[state]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** The composed face, small, after the other bots of its environment. */
export function FaceBesideTeam(props: {
  environmentId: EnvironmentId | null;
  team: ReadonlyArray<Bot>;
  name: string;
  /** The composed face, 24 px wide. */
  face: ReactNode;
}) {
  const id = useId();
  if (props.team.length === 0) return null;
  return (
    <div className="flex flex-col items-center gap-2">
      <h2 id={id} className="text-xs text-muted-foreground">
        <T>Next to your team</T>
      </h2>
      <ul aria-labelledby={id} className="flex flex-wrap items-center justify-center gap-2">
        {props.team.map((bot) => (
          <li key={bot.id} className="flex">
            <Tooltip>
              <TooltipTrigger render={<span className="flex" />}>
                <StillBotAvatar environmentId={props.environmentId} bot={bot} size={24} />
                <span className="sr-only">{bot.name}</span>
              </TooltipTrigger>
              <TooltipPopup>{bot.name}</TooltipPopup>
            </Tooltip>
          </li>
        ))}
        <li data-testid="composed-face-in-team" className="flex rounded-lg p-1 ring-2 ring-primary">
          {props.face}
          <span className="sr-only">{props.name}</span>
        </li>
      </ul>
    </div>
  );
}

/** What went wrong, the buttons that change the whole face at once, then the page's own. */
export function FaceActions(props: {
  choice: ReturnType<typeof useFaceChoice>;
  hasPhoto: boolean;
  disabled: boolean;
  children: ReactNode;
}) {
  const { choice, disabled } = props;
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-col gap-3 border-t px-4 py-3 @3xl:px-5">
      {choice.error === null ? null : (
        <p role="alert" className="text-sm text-destructive-foreground">
          {choice.error}
        </p>
      )}
      <p role="status" className="sr-only">
        {choice.announcement}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" disabled={disabled} onClick={choice.shuffle}>
          <T>Surprise me</T>
        </Button>
        {props.hasPhoto ? (
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => choice.wear({})}
          >
            <T>Remove the photo</T>
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => fileInput.current?.click()}
          >
            <T>Import a photo</T>
          </Button>
        )}
        <input
          ref={fileInput}
          type="file"
          accept={BOT_PHOTO_TYPES.join(",")}
          hidden
          onChange={(event) => {
            void choice.importPhoto(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        <div className="ms-auto flex min-w-0 items-center gap-2">{props.children}</div>
      </div>
    </div>
  );
}
