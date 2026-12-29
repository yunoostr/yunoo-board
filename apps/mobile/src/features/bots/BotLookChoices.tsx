import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import { type BotLook, botLookOf, type BotLookParts } from "@yunoo/shared/botLook";
import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";

import { Bouille } from "../../components/Bouille";
import { AppText as Text } from "../../components/ui/AppText";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { cn } from "../../lib/cn";
import { DEFAULT_BASE_FONT_SIZE } from "../../lib/appearancePreferences";
import { useConjunction } from "../automations/automationText";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useAccessoryNames } from "./accessoryNames";
import { useColorNames, useShapeNames } from "./lookNames";

/** One choice of a radio group; its name shows under it unless the drawing says it. */
function Tile(props: {
  readonly label: string;
  readonly caption?: string;
  readonly checked: boolean;
  readonly columns: number;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.checked }}
      onPress={props.onPress}
      className={cn(
        "min-h-13 items-center justify-center gap-1.5 rounded-2xl border-2 px-0.5 py-2 active:opacity-70",
        props.checked ? "border-primary-text bg-grouped-card" : "border-transparent",
      )}
      style={{ width: `${100 / props.columns}%` }}
    >
      {props.children}
      {props.caption === undefined ? null : (
        <Text
          className={cn(
            "text-center text-2xs",
            props.checked ? "text-foreground" : "text-foreground-muted",
          )}
        >
          {props.caption}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * The shape, the color and the accessory of a drawn face, a tab each. None is checked while a
 * photo is worn instead.
 */
export function BotLookChoices(props: {
  readonly look: BotLook;
  readonly worn: boolean;
  /** What the bot's environment can keep; a part with a single choice has no tab. */
  readonly parts: BotLookParts;
  /** The other bots of the environment, shown on the colors they wear. */
  readonly team: ReadonlyArray<Pick<ShownBot, "name" | "picture">>;
  readonly onChange: (part: Partial<BotLook>) => void;
}) {
  const gt = useGT();
  const conjunction = useConjunction();
  const shapeNames = useShapeNames();
  const colorNames = useColorNames();
  const accessoryNames = useAccessoryNames();
  const { fontScale } = useWindowDimensions();
  const { appearance } = useAppearancePreferences();
  const [picked, setPicked] = useState<keyof BotLook>("shape");
  const { look, worn, parts, onChange } = props;
  // Larger text takes wider tiles, down to two a row, so a name is not cut in the middle.
  const textScale = Math.max(1, (fontScale * appearance.baseFontSize) / DEFAULT_BASE_FONT_SIZE);
  const columnsOf = (columns: number) => Math.max(2, Math.floor(columns / textScale));
  const tabs = [
    { value: "shape" as const, label: gt({ context: "of a bot's face" })`Shape` },
    { value: "color" as const, label: gt`Color` },
    { value: "accessory" as const, label: gt`Accessory` },
  ].filter((tab) => tab.value !== "shape" || parts.shapes.length > 1);
  const tab = tabs.some((entry) => entry.value === picked) ? picked : "color";
  const title =
    tab === "shape" ? gt`Its shape` : tab === "color" ? gt`Its color` : gt`Its accessory`;
  const wearers = props.team.flatMap(({ name, picture }) =>
    picture.kind === "yunoo" ? [{ name, look: botLookOf(picture) }] : [],
  );

  return (
    <View className="gap-3">
      <SegmentedControl role="tab" options={tabs} selected={tab} onSelect={setPicked} />
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={title}
        className="flex-row flex-wrap gap-y-1"
      >
        {tab === "shape"
          ? parts.shapes.map((shape) => (
              <Tile
                key={shape}
                label={shapeNames[shape]}
                caption={shapeNames[shape]}
                checked={worn && look.shape === shape}
                columns={columnsOf(4)}
                onPress={() => onChange({ shape })}
              >
                <Bouille
                  still
                  shape={shape}
                  color={look.color}
                  accessory="none"
                  state="idle"
                  size={52}
                />
              </Tile>
            ))
          : tab === "color"
            ? parts.colors.map((color) => {
                const taken = wearers.filter((bot) => bot.look.color === color);
                const [first] = taken;
                const bots = conjunction(taken.map((bot) => bot.name));
                return (
                  <Tile
                    key={color}
                    label={
                      first === undefined
                        ? colorNames[color]
                        : gt`${{ color: colorNames[color] }}, already worn by ${{ bots }}`
                    }
                    checked={worn && look.color === color}
                    columns={4}
                    onPress={() => onChange({ color })}
                  >
                    <View
                      className="size-9 rounded-full border border-black/10"
                      style={{ backgroundColor: color }}
                    >
                      {first === undefined ? null : (
                        <View className="absolute -bottom-1 -end-2">
                          <Bouille still {...first.look} state="idle" size={20} />
                        </View>
                      )}
                    </View>
                  </Tile>
                );
              })
            : parts.accessories.map((accessory) => (
                <Tile
                  key={accessory}
                  label={accessoryNames[accessory]}
                  caption={accessoryNames[accessory]}
                  checked={worn && look.accessory === accessory}
                  columns={columnsOf(5)}
                  onPress={() => onChange({ accessory })}
                >
                  <Bouille still {...look} accessory={accessory} state="idle" size={48} />
                </Tile>
              ))}
      </View>
    </View>
  );
}
