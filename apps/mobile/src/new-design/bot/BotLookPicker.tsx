import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import { type BotLook, botLookOf, type BotLookParts } from "@yunoo/shared/botLook";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { Bouille } from "../../components/Bouille";
import { useConjunction } from "../../features/automations/automationText";
import { useAccessoryNames } from "../../features/bots/accessoryNames";
import { useColorNames, useShapeNames } from "../../features/bots/lookNames";
import { ND } from "../metrics";
import { NdChoice, NdChoiceGrid, NdSegments } from "../NdChoices";

const FACE_SIZE = 48;
const FACE_CELL = 64;
const COLOR_SIZE = 28;

/** The shape, the color and the accessory of a drawn face. None is chosen while a photo is worn. */
export function BotLookPicker(props: {
  readonly look: BotLook;
  readonly worn: boolean;
  /** What the bot's environment can keep; a part with a single choice has no segment. */
  readonly parts: BotLookParts;
  /** The other bots of the environment, shown on the colors they wear. */
  readonly team: ReadonlyArray<Pick<ShownBot, "name" | "picture">>;
  readonly part: keyof BotLook;
  readonly onPartChange: (part: keyof BotLook) => void;
  readonly onChange: (part: Partial<BotLook>) => void;
}) {
  const gt = useGT();
  const { parts } = props;
  const segments = [
    { value: "shape" as const, label: gt({ context: "of a bot's face" })`Shape` },
    { value: "color" as const, label: gt`Color` },
    { value: "accessory" as const, label: gt`Accessory` },
  ].filter((segment) => segment.value !== "shape" || parts.shapes.length > 1);
  const part = segments.some((segment) => segment.value === props.part) ? props.part : "color";
  return (
    <View>
      <NdSegments options={segments} selected={part} onSelect={props.onPartChange} />
      <View style={{ paddingTop: 8, paddingBottom: 12 }}>
        {part === "shape" ? (
          <ShapeGrid {...props} />
        ) : part === "color" ? (
          <ColorGrid {...props} />
        ) : (
          <AccessoryGrid {...props} />
        )}
      </View>
    </View>
  );
}

type GridProps = Pick<
  Parameters<typeof BotLookPicker>[0],
  "look" | "worn" | "parts" | "team" | "onChange"
>;

function ShapeGrid({ look, worn, parts, onChange }: GridProps) {
  const gt = useGT();
  const names = useShapeNames();
  return (
    <NdChoiceGrid label={gt`Its shape`} columns={4}>
      {parts.shapes.map((shape) => (
        <NdChoice
          key={shape}
          label={names[shape]}
          chosen={worn && look.shape === shape}
          height={FACE_CELL}
          onPress={() => onChange({ shape })}
        >
          <Bouille still {...look} shape={shape} state="idle" size={FACE_SIZE} />
        </NdChoice>
      ))}
    </NdChoiceGrid>
  );
}

function ColorGrid({ look, worn, parts, team, onChange }: GridProps) {
  const gt = useGT();
  const conjunction = useConjunction();
  const names = useColorNames();
  const wearers = team.flatMap(({ name, picture }) =>
    picture.kind === "yunoo" ? [{ name, look: botLookOf(picture) }] : [],
  );
  return (
    <NdChoiceGrid label={gt`Its color`} columns={8} gap={0}>
      {parts.colors.map((color) => {
        const taken = wearers.filter((bot) => bot.look.color === color);
        const [first] = taken;
        const bots = conjunction(taken.map((bot) => bot.name));
        return (
          <NdChoice
            key={color}
            label={
              first === undefined
                ? names[color]
                : gt`${{ color: names[color] }}, already worn by ${{ bots }}`
            }
            chosen={worn && look.color === color}
            height={ND.touch}
            onPress={() => onChange({ color })}
          >
            <View
              className="rounded-full"
              style={{ width: COLOR_SIZE, height: COLOR_SIZE, backgroundColor: color }}
            >
              {first === undefined ? null : (
                <View className="absolute" style={{ right: -6, bottom: -4 }}>
                  <Bouille still {...first.look} state="idle" size={18} />
                </View>
              )}
            </View>
          </NdChoice>
        );
      })}
    </NdChoiceGrid>
  );
}

function AccessoryGrid({ look, worn, parts, onChange }: GridProps) {
  const gt = useGT();
  const names = useAccessoryNames();
  return (
    <NdChoiceGrid label={gt`Its accessory`} columns={5}>
      {parts.accessories.map((accessory) => (
        <NdChoice
          key={accessory}
          label={names[accessory]}
          chosen={worn && look.accessory === accessory}
          height={FACE_CELL}
          onPress={() => onChange({ accessory })}
        >
          <Bouille still {...look} accessory={accessory} state="idle" size={FACE_SIZE} />
        </NdChoice>
      ))}
    </NdChoiceGrid>
  );
}
