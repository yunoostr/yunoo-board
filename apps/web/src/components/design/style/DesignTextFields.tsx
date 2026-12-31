import type { DesignProps } from "@yunoo/contracts";
import { DEFAULT_DESIGN_FONT } from "@yunoo/shared/designFonts";
import { isDesignNote } from "@yunoo/shared/designNotes";
import { useGT } from "gt-react";
import {
  ALargeSmallIcon,
  CaseLowerIcon,
  CaseSensitiveIcon,
  CaseUpperIcon,
  ListIcon,
  ListOrderedIcon,
  type IconComponent,
  MinusIcon,
  MoveHorizontalIcon,
  StrikethroughIcon,
  TextAlignCenterIcon,
  TextAlignEndIcon,
  TextAlignJustifyIcon,
  TextAlignStartIcon,
  UnderlineIcon,
  UnfoldVerticalIcon,
} from "~/icons";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";

import { DesignNumberField, readNumber } from "../DesignFields";
import type { TextFont } from "../fonts/designFonts";
import { DesignFontField } from "../fonts/DesignFontField";
import { fontUses, nearestWeight } from "../fonts/fontsOfText";
import { type DesignTextSetting, textSetting, textSettingPatch } from "../designText";
import { TextStyleField } from "../library/TextStyleField";
import { DesignSection, type DesignSectionProps, DesignSelect, useShare } from "./DesignStyleParts";

/** What was typed, when the file takes it. */
const readWithin = (minimum: number, maximum: number) => (text: string) => {
  const value = readNumber(text);
  return value === null || value < minimum || value > maximum ? null : value;
};
/** 120 % is 1.2. */
const readShareWithin = (minimum: number, maximum: number) => (text: string) => {
  const value = readWithin(minimum * 100, maximum * 100)(text.replace(/[%٪]/g, ""));
  return value === null ? null : Math.round(value * 100) / 10_000;
};
const readFontSize = readWithin(0.1, 10_000);
const readLineHeight = readShareWithin(0, 100);
const readSpacing = readShareWithin(-10, 100);

/**
 * How a text is written. A setting is the whole text's: where parts of it differ it says so, and
 * once chosen it is the same everywhere.
 */
export function DesignTextFields({
  props,
  isStyle = false,
  disabled,
  onSet,
  onFont,
}: {
  readonly props: DesignProps;
  /** They are those of a saved style, which has no words, no lines and no box. */
  readonly isStyle?: boolean;
  readonly disabled: boolean;
  readonly onSet: DesignSectionProps["onSet"];
  /** Returns false when the text is gone, or can no longer be changed. */
  readonly onFont: (font: TextFont) => boolean;
}) {
  const gt = useGT();
  const share = useShare(1);
  const set = (name: DesignTextSetting, value: string | number) =>
    onSet(textSettingPatch(props, name, value));
  const numberOf = (name: DesignTextSetting) => {
    const value = textSetting(props, name);
    return typeof value === "number" ? value : null;
  };
  const wordOf = (name: DesignTextSetting) => {
    const value = textSetting(props, name);
    return value === null ? null : String(value);
  };

  const fonts = fontUses(props).map(({ font }) => font ?? DEFAULT_DESIGN_FONT);
  const weights = [
    { value: "100", label: gt({ context: "how thick letters are" })`Thin` },
    { value: "200", label: gt({ context: "how thick letters are" })`Extra light` },
    { value: "300", label: gt({ context: "how thick letters are" })`Light` },
    { value: "400", label: gt({ context: "how thick letters are" })`Regular` },
    { value: "500", label: gt({ context: "how thick letters are" })`Medium` },
    { value: "600", label: gt({ context: "how thick letters are" })`Semibold` },
    { value: "700", label: gt({ context: "how thick letters are" })`Bold` },
    { value: "800", label: gt({ context: "how thick letters are" })`Extra bold` },
    { value: "900", label: gt({ context: "how thick letters are" })`Black` },
  ].filter(({ value }) =>
    // Those that at least one of its fonts has.
    fonts.some(({ lightest, heaviest }) => Number(value) >= lightest && Number(value) <= heaviest),
  );
  const [font, another] = fonts;
  const said = numberOf("fontWeight");
  // Letters are drawn in the nearest that their font has.
  const weight =
    said === null
      ? null
      : String(font === undefined || another !== undefined ? said : nearestWeight(font, said));
  // One between two of these, as an agent may write, has no name.
  if (weight !== null && !weights.some(({ value }) => value === weight)) {
    weights.push({ value: weight, label: weight });
  }
  const { align, grow, list } = props;
  return (
    <DesignSection title={gt`Text`} isEmpty={false}>
      <div className="grid grid-cols-2 gap-2">
        {isStyle ? null : <TextStyleField props={props} disabled={disabled} onSet={onSet} />}
        <DesignFontField props={props} disabled={disabled} onFont={onFont} />
        <DesignSelect
          label={gt`Weight of the letters`}
          value={weight}
          choices={weights}
          disabled={disabled}
          onChoose={(value) => set("fontWeight", Number(value))}
        />
        <DesignNumberField
          label={gt`Size of the letters`}
          sign={<ALargeSmallIcon />}
          value={numberOf("fontSize")}
          read={readFontSize}
          disabled={disabled}
          onCommit={(value) => set("fontSize", value)}
        />
        <DesignNumberField
          label={gt`Line height`}
          sign={<UnfoldVerticalIcon />}
          value={numberOf("lineHeight")}
          read={readLineHeight}
          show={share}
          disabled={disabled}
          onCommit={(value) => set("lineHeight", value)}
        />
        <DesignNumberField
          label={gt`Letter spacing`}
          sign={<MoveHorizontalIcon />}
          value={numberOf("letterSpacing")}
          read={readSpacing}
          show={share}
          disabled={disabled}
          onCommit={(value) => set("letterSpacing", value)}
        />
        {isStyle ? null : (
          <IconChoices
            label={gt`Alignment of the text`}
            value={typeof align === "string" ? align : "start"}
            choices={[
              ["start", TextAlignStartIcon, gt`Text on the left`],
              ["center", TextAlignCenterIcon, gt`Text in the center`],
              ["end", TextAlignEndIcon, gt`Text on the right`],
              ["justify", TextAlignJustifyIcon, gt`Justified text`],
            ]}
            disabled={disabled}
            onChoose={(next) =>
              onSet({ align: next === undefined || next === "start" ? null : next })
            }
          />
        )}
        <IconChoices
          label={gt`Capital letters`}
          value={wordOf("transform")}
          choices={[
            ["none", MinusIcon, gt`As typed`],
            ["uppercase", CaseUpperIcon, gt`All capitals`],
            ["lowercase", CaseLowerIcon, gt`No capitals`],
            ["capitalize", CaseSensitiveIcon, gt`A capital for each word`],
          ]}
          disabled={disabled}
          onChoose={(next) => set("transform", next ?? "none")}
        />
        <IconChoices
          label={gt`Lines on the text`}
          value={wordOf("decoration")}
          choices={[
            ["underline", UnderlineIcon, gt`Underlined`],
            ["line-through", StrikethroughIcon, gt`Struck through`],
          ]}
          canBeNone
          disabled={disabled}
          onChoose={(next) => set("decoration", next ?? "none")}
        />
        {isStyle ? null : (
          <>
            <IconChoices
              label={gt({ context: "bullets or numbers before each line of a text" })`List`}
              value={typeof list === "string" ? list : "none"}
              choices={[
                ["bullet", ListIcon, gt`Bulleted list`],
                ["number", ListOrderedIcon, gt`Numbered list`],
              ]}
              canBeNone
              disabled={disabled}
              onChoose={(next) => onSet({ list: next ?? null })}
            />
            {isDesignNote({ type: "text", props }) ? null : (
              <div className="col-span-2">
                <DesignSelect
                  label={gt`Size of the text box`}
                  value={grow === "width" || grow === "height" ? grow : "none"}
                  choices={[
                    { value: "width", label: gt`Fits its content` },
                    { value: "height", label: gt`Fixed width` },
                    { value: "none", label: gt`Fixed size` },
                  ]}
                  disabled={disabled}
                  onChoose={(next) => onSet({ grow: next })}
                />
              </div>
            )}
          </>
        )}
      </div>
    </DesignSection>
  );
}

function IconChoices({
  label,
  value,
  choices,
  canBeNone = false,
  disabled,
  onChoose,
}: {
  readonly label: string;
  /** Null when parts of the text differ. */
  readonly value: string | null;
  readonly choices: ReadonlyArray<readonly [value: string, icon: IconComponent, label: string]>;
  /** Whether a press on what is chosen takes it back. */
  readonly canBeNone?: boolean;
  readonly disabled: boolean;
  readonly onChoose: (value: string | undefined) => void;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      className="w-full"
      disabled={disabled}
      value={value === null ? [] : [value]}
      onValueChange={([next]) => {
        if (next !== undefined || canBeNone) onChoose(next);
      }}
    >
      {choices.map(([each, Icon, name]) => (
        <SharedTooltipTrigger
          key={each}
          label={name}
          render={<Toggle value={each} aria-label={name} className="min-w-0 flex-1" />}
        >
          <Icon />
        </SharedTooltipTrigger>
      ))}
    </ToggleGroup>
  );
}
