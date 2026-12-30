import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import { BOT_ACCESSORIES, BOT_COLORS, BOT_SHAPES, type Bot } from "@yunoo/contracts";
import type { BotLook } from "@yunoo/shared/botLook";
import { useGT } from "gt-react";
import { ImageIcon, ShuffleIcon } from "lucide-react";
import { type ReactNode, useRef } from "react";

import { cn } from "~/lib/utils";
import { useAccessoryNames } from "../../bots/accessoryNames";
import { useWornColors } from "../../bots/BotLookChoices";
import { BOT_PHOTO_TYPES } from "../../bots/botPhoto";
import { useShapeNames } from "../../bots/lookNames";
import type { useFaceChoice } from "../../bots/useFaceChoice";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { FlatLook } from "../FlatFace";
import { PageButton } from "../PageButton";
import { Block } from "./Block";

/** One of the choices, named by its tooltip and for screen readers. */
function Choice(props: {
  readonly value: string;
  readonly label: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <RadioPrimitive.Root
            value={props.value}
            aria-label={props.label}
            className={cn(
              "relative grid min-w-0 cursor-pointer place-items-center rounded-nd-item border border-transparent outline-none hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-checked:border-nd-line-selected data-checked:bg-nd-selected-in-panel data-disabled:pointer-events-none data-disabled:opacity-50",
              props.className,
            )}
          />
        }
      >
        {props.children}
      </TooltipTrigger>
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  );
}

/** A titled set of choices, one at a time, with the name of the chosen one beside the title. */
function Choices<Value extends string>(props: {
  readonly title: string;
  /** Null while something else than the look is the bot's face, such as a photo. */
  readonly value: Value | null;
  readonly chosen: string;
  readonly disabled: boolean;
  readonly className: string;
  readonly onChange: (value: Value) => void;
  readonly children: ReactNode;
}) {
  return (
    <Block
      title={props.title}
      action={
        props.value === null ? null : (
          <span aria-hidden className="text-xs text-nd-text-faint">
            {props.chosen}
          </span>
        )
      }
    >
      <RadioGroupPrimitive
        aria-label={props.title}
        value={props.value}
        disabled={props.disabled}
        onValueChange={(value: Value | null) => {
          if (value !== null) props.onChange(value);
        }}
        className={cn("-mx-1 grid gap-1", props.className)}
      >
        {props.children}
      </RadioGroupPrimitive>
    </Block>
  );
}

/** The three choices of a drawn face; none is checked while a photo is worn over it. */
export function FaceChoices(props: {
  readonly look: BotLook;
  readonly worn: boolean;
  readonly disabled: boolean;
  /** The other bots of the machine, shown on the colors they wear. */
  readonly team: ReadonlyArray<Pick<Bot, "name" | "picture">>;
  /** Lower tiles, in a dialog. */
  readonly compact?: boolean;
  readonly onChange: (part: Partial<BotLook>) => void;
}) {
  const { look, worn, disabled, compact = false, onChange } = props;
  const gt = useGT();
  const shapeNames = useShapeNames();
  const accessoryNames = useAccessoryNames();
  const wornColor = useWornColors(props.team);
  const tile = compact ? "h-11.5" : "h-13";
  return (
    <>
      <Choices
        title={gt`Its shape`}
        value={worn ? look.shape : null}
        chosen={shapeNames[look.shape]}
        disabled={disabled}
        className="grid-cols-4 @lg:grid-cols-8"
        onChange={(shape) => onChange({ shape })}
      >
        {BOT_SHAPES.map((shape) => (
          <Choice key={shape} value={shape} label={shapeNames[shape]} className={tile}>
            <FlatLook
              still
              look={{ shape, color: look.color, accessory: "none" }}
              mood="idle"
              size={36}
            />
          </Choice>
        ))}
      </Choices>
      <Choices
        title={gt`Its color`}
        value={worn ? look.color : null}
        chosen={wornColor(look.color).label}
        disabled={disabled}
        className="grid-cols-8"
        onChange={(color) => onChange({ color })}
      >
        {BOT_COLORS.map((color) => {
          const { label, wearer } = wornColor(color);
          return (
            <Choice
              key={color}
              value={color}
              label={label}
              className={compact ? "h-9" : "h-10"}
            >
              <span className="relative flex">
                <span
                  className="size-5.5 rounded-full border border-nd-text/12"
                  style={{ backgroundColor: color }}
                />
                {wearer === undefined ? null : (
                  <span data-testid="color-wearer" className="absolute -end-2 -bottom-1">
                    <FlatLook still look={wearer} mood="idle" size={16} />
                  </span>
                )}
              </span>
            </Choice>
          );
        })}
      </Choices>
      <Choices
        title={gt`Its accessory`}
        value={worn ? look.accessory : null}
        chosen={accessoryNames[look.accessory]}
        disabled={disabled}
        className="grid-cols-5 @lg:grid-cols-10"
        onChange={(accessory) => onChange({ accessory })}
      >
        {BOT_ACCESSORIES.map((accessory) => (
          <Choice
            key={accessory}
            value={accessory}
            label={accessoryNames[accessory]}
            className={tile}
          >
            <FlatLook
              still
              look={{ shape: look.shape, color: look.color, accessory }}
              mood="idle"
              size={36}
            />
          </Choice>
        ))}
      </Choices>
    </>
  );
}

/** The buttons that change the whole face at once, and what a screen reader hears of it. */
export function FaceTools(props: {
  readonly choice: ReturnType<typeof useFaceChoice>;
  readonly hasPhoto: boolean;
  readonly disabled: boolean;
}) {
  const { choice, disabled, hasPhoto } = props;
  const gt = useGT();
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap gap-1.5">
      <p role="status" className="sr-only">
        {choice.announcement}
      </p>
      <PageButton disabled={disabled} onClick={choice.shuffle}>
        <ShuffleIcon aria-hidden />
        {gt`Surprise me`}
      </PageButton>
      <PageButton disabled={disabled} onClick={() => fileInput.current?.click()}>
        <ImageIcon aria-hidden />
        {hasPhoto ? gt`Change the photo` : gt`Add a photo`}
      </PageButton>
      {hasPhoto ? (
        <PageButton disabled={disabled} onClick={() => choice.wear({})}>
          {gt`Remove the photo`}
        </PageButton>
      ) : null}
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
    </div>
  );
}
