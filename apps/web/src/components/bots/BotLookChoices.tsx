import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { BOT_ACCESSORIES, BOT_COLORS, BOT_SHAPES, type Bot } from "@yunoo/contracts";
import { type BotLook, botLookOf } from "@yunoo/shared/botLook";
import { useGT, useLocale } from "gt-react";
import { type ReactNode, useId } from "react";

import { cn } from "~/lib/utils";
import { RadioGroup } from "../ui/radio-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useAccessoryNames } from "./accessoryNames";
import { Bouille } from "./Bouille";
import { useColorNames, useShapeNames } from "./lookNames";

type ChoiceProps<Value> = {
  look: BotLook;
  /** False while something else than the look is the bot's face, such as a photo. */
  worn?: boolean;
  disabled?: boolean;
  onChange: (value: Value) => void;
};

const TILE_CLASS =
  "flex min-w-0 cursor-pointer flex-col items-center gap-1.5 rounded-xl pt-2 pb-1.5 text-center text-xs text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 data-checked:bg-accent data-checked:text-foreground data-checked:ring-2 data-checked:ring-inset data-checked:ring-primary focus-visible:data-checked:ring-3 data-disabled:pointer-events-none data-disabled:opacity-50";

/** A titled set of choices, one at a time: arrows move and choose, as in any radio group. */
function LookChoice<Value extends string>(props: {
  title: string;
  value: Value | null;
  disabled: boolean;
  className: string;
  onChange: (value: Value) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="flex flex-col gap-2">
      <h2 id={id} className="text-sm font-semibold">
        {props.title}
      </h2>
      <RadioGroup
        aria-labelledby={id}
        value={props.value}
        disabled={props.disabled}
        onValueChange={(value: Value | null) => {
          if (value !== null) props.onChange(value);
        }}
      >
        <div className={cn("grid gap-0.5 @sm:gap-1", props.className)}>{props.children}</div>
      </RadioGroup>
    </section>
  );
}

function BotShapeChoice({
  look,
  worn = true,
  disabled = false,
  onChange,
}: ChoiceProps<BotLook["shape"]>) {
  const gt = useGT();
  const names = useShapeNames();
  return (
    <LookChoice
      title={gt`Its shape`}
      value={worn ? look.shape : null}
      disabled={disabled}
      className="grid-cols-4 @lg:grid-cols-8"
      onChange={onChange}
    >
      {BOT_SHAPES.map((shape) => (
        <RadioPrimitive.Root key={shape} value={shape} className={TILE_CLASS}>
          <Bouille still shape={shape} color={look.color} accessory="none" state="idle" size={40} />
          <span className="max-w-full hyphens-auto wrap-break-word">{names[shape]}</span>
        </RadioPrimitive.Root>
      ))}
    </LookChoice>
  );
}

/** What a color is called, with the bots of `team` that wear it, and the look of the first. */
export function useWornColors(team: ReadonlyArray<Pick<Bot, "name" | "picture">>) {
  const gt = useGT();
  const locale = useLocale();
  const names = useColorNames();
  const wearers = team.flatMap(({ name, picture }) =>
    picture.kind === "yunoo" ? [{ name, look: botLookOf(picture) }] : [],
  );
  return (color: BotLook["color"]) => {
    const taken = wearers.filter((bot) => bot.look.color === color);
    const bots = new Intl.ListFormat(locale, { type: "conjunction" }).format(
      taken.map((bot) => bot.name),
    );
    return {
      wearer: taken[0]?.look,
      label:
        taken.length === 0
          ? names[color]
          : gt`${{ color: names[color] }}, already worn by ${{ bots }}`,
    };
  };
}

/** A color another bot of `team` already has shows that bot, and can still be picked. */
function BotColorChoice({
  look,
  worn = true,
  disabled = false,
  onChange,
  team,
}: ChoiceProps<BotLook["color"]> & { team: ReadonlyArray<Pick<Bot, "name" | "picture">> }) {
  const gt = useGT();
  const wornColor = useWornColors(team);
  return (
    <LookChoice
      title={gt`Its color`}
      value={worn ? look.color : null}
      disabled={disabled}
      className="grid-cols-8"
      onChange={onChange}
    >
      {BOT_COLORS.map((color) => {
        const { label, wearer } = wornColor(color);
        return (
          <Tooltip key={color}>
            <TooltipTrigger
              render={
                <RadioPrimitive.Root
                  value={color}
                  aria-label={label}
                  className="relative mx-auto grid size-9 cursor-pointer place-items-center rounded-xl outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 data-checked:ring-2 data-checked:ring-inset data-checked:ring-primary focus-visible:data-checked:ring-3 data-disabled:pointer-events-none data-disabled:opacity-50"
                />
              }
            >
              <span
                className="size-6 rounded-full inset-shadow-sm ring-1 ring-black/10"
                style={{ backgroundColor: color }}
              />
              {wearer === undefined ? null : (
                <span data-testid="color-wearer" className="absolute -end-0.5 bottom-0">
                  <Bouille still {...wearer} state="idle" size={16} />
                </span>
              )}
            </TooltipTrigger>
            <TooltipPopup>{label}</TooltipPopup>
          </Tooltip>
        );
      })}
    </LookChoice>
  );
}

function BotAccessoryChoice({
  look,
  worn = true,
  disabled = false,
  onChange,
}: ChoiceProps<BotLook["accessory"]>) {
  const gt = useGT();
  const names = useAccessoryNames();
  return (
    <LookChoice
      title={gt`Its accessory`}
      value={worn ? look.accessory : null}
      disabled={disabled}
      className="grid-cols-5"
      onChange={onChange}
    >
      {BOT_ACCESSORIES.map((accessory) => (
        <RadioPrimitive.Root key={accessory} value={accessory} className={TILE_CLASS}>
          <Bouille still {...look} accessory={accessory} state="idle" size={44} />
          <span className="max-w-full hyphens-auto wrap-break-word">{names[accessory]}</span>
        </RadioPrimitive.Root>
      ))}
    </LookChoice>
  );
}

/** The three choices of a drawn face; none is checked while a photo is worn over it. */
export function BotLookChoices(props: {
  look: BotLook;
  worn: boolean;
  disabled: boolean;
  /** The other bots of the environment, shown on the colors they wear. */
  team: ReadonlyArray<Pick<Bot, "name" | "picture">>;
  onChange: (part: Partial<BotLook>) => void;
}) {
  const { onChange, team, ...shared } = props;
  return (
    <div className="@container flex min-w-0 flex-col gap-6 px-4 py-5 @3xl:px-5">
      <BotShapeChoice {...shared} onChange={(shape) => onChange({ shape })} />
      <BotColorChoice {...shared} team={team} onChange={(color) => onChange({ color })} />
      <BotAccessoryChoice {...shared} onChange={(accessory) => onChange({ accessory })} />
    </div>
  );
}
