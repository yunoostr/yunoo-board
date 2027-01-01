import type { ReactNode } from "react";
import { Pressable, View, type PressableProps } from "react-native";

import type { AppSymbolName } from "../components/ui/AppSymbol";
import { cn } from "../lib/cn";
import { ND } from "./metrics";
import { NdIcon } from "./NdIcon";
import { NdText } from "./NdText";
import { useLargeText } from "./useLargeText";

type RowAction = {
  readonly onPress?: () => void;
  readonly onLongPress?: () => void;
  /** From the `Menu` around the row: how it tells the touch that opened it from the next one. */
  readonly onTouchStart?: PressableProps["onTouchStart"];
  readonly disabled?: boolean;
  readonly selected?: boolean;
  /** Ticked or not, for a row that is a box to tick. */
  readonly checked?: boolean;
  /** What a screen reader says; the texts of the row when left out. */
  readonly accessibilityLabel?: string;
};

/** The box of a row: something to touch when it does something, a plain view when it does not. */
function RowBox(props: RowAction & { readonly minHeight: number; readonly children: ReactNode }) {
  const { onPress, onLongPress } = props;
  const className = "w-full flex-row items-center";
  const style = {
    minHeight: props.minHeight,
    gap: ND.rowGap,
    paddingHorizontal: ND.gutter,
    paddingVertical: 7,
  };
  if (!onPress && !onLongPress) {
    return (
      <View
        className={className}
        style={style}
        accessible={props.accessibilityLabel !== undefined}
        accessibilityLabel={props.accessibilityLabel}
      >
        {props.children}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole={props.checked === undefined ? "button" : "checkbox"}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{
        disabled: props.disabled === true,
        ...(props.checked === undefined ? {} : { checked: props.checked }),
        ...(props.selected === undefined ? {} : { selected: props.selected }),
      }}
      disabled={props.disabled}
      onPress={onPress}
      onLongPress={onLongPress}
      onTouchStart={props.onTouchStart}
      className={cn(className, "active:opacity-55 disabled:opacity-40")}
      style={style}
    >
      {props.children}
    </Pressable>
  );
}

/** What starts a row, in a column as wide for an icon as for a state, so the titles line up. */
export function NdRowIcon(props: { readonly children: ReactNode }) {
  return (
    <View className="shrink-0 items-center" style={{ width: ND.iconColumn }}>
      {props.children}
    </View>
  );
}

/** A row of a list, the same in a page and in a sheet. */
export function NdRow(
  props: RowAction & {
    readonly title: string;
    /** The title is a name from code, such as a variable. */
    readonly code?: boolean;
    /** How many lines the title may take; two hold every title of the design. */
    readonly titleLines?: number;
    readonly subtitle?: ReactNode;
    readonly icon?: AppSymbolName;
    /** An `accent-…` class; muted when left out. */
    readonly iconColorClassName?: string;
    /** In place of the icon: a face, or a state in an `NdRowIcon`. */
    readonly leading?: ReactNode;
    /** The value or the time at the end. A text is drawn here; anything else draws itself. */
    readonly trailing?: ReactNode;
    /** It opens a page. */
    readonly chevron?: boolean;
    /** As tall as a row with a subtitle, among rows that have one. */
    readonly tall?: boolean;
    /** Unread, or otherwise standing out. A selected row does too. */
    readonly strong?: boolean;
    /** In a sheet of threads, those that are not open. */
    readonly muted?: boolean;
  },
) {
  const large = useLargeText();
  const { title, subtitle, trailing } = props;
  const end =
    typeof trailing === "string" || typeof trailing === "number" ? (
      <NdText
        size="secondary"
        className="shrink-0 text-nd-faint"
        style={large ? undefined : { maxWidth: "56%" }}
        numberOfLines={large ? undefined : 1}
      >
        {trailing}
      </NdText>
    ) : (
      trailing
    );
  return (
    <RowBox {...props} minHeight={props.tall || subtitle !== undefined ? ND.tallRow : ND.row}>
      {props.leading ??
        (props.icon === undefined ? null : (
          <NdRowIcon>
            <NdIcon
              name={props.icon}
              tintColorClassName={props.iconColorClassName ?? "accent-nd-muted"}
            />
          </NdRowIcon>
        ))}
      <View className="min-w-0 flex-1">
        <NdText
          size={props.code ? "secondary" : "body"}
          weight={props.strong || props.selected ? "semibold" : "regular"}
          className={cn(
            props.code && "font-mono",
            props.muted && !props.selected && "text-nd-muted",
          )}
          // Larger text needs as many lines as it takes.
          numberOfLines={large ? undefined : (props.titleLines ?? 2)}
        >
          {title}
        </NdText>
        {typeof subtitle === "string" ? (
          <NdText size="secondary" className="mt-px text-nd-muted">
            {subtitle}
          </NdText>
        ) : (
          subtitle
        )}
        {large ? end : null}
      </View>
      {large ? null : end}
      {props.chevron ? (
        <View style={{ marginLeft: -6, marginRight: -4 }}>
          <NdIcon name="chevron.right" size={ND.smallIcon} tintColorClassName="accent-nd-faint" />
        </View>
      ) : null}
    </RowBox>
  );
}

/** A bot in the list of discussions: its face, its last words and when it said them. */
export function NdBotRow(
  props: RowAction & {
    /** `ND.botFace` wide. */
    readonly face: ReactNode;
    readonly name: string;
    readonly line: string;
    /** Under the line, such as who wrote it when that is not the bot. */
    readonly note?: string | undefined;
    readonly time?: ReactNode;
    /** It waits for an answer, so its words are as dark as its name. */
    readonly waiting?: boolean;
  },
) {
  const large = useLargeText();
  const time =
    props.time === undefined ? null : (
      <NdText size="caption" className="text-nd-faint">
        {props.time}
      </NdText>
    );
  return (
    <RowBox {...props} minHeight={ND.botRow}>
      {props.face}
      <View className="min-w-0 flex-1">
        <View className="flex-row items-center" style={{ gap: 12 }}>
          <NdText
            weight="semibold"
            className="min-w-0 flex-1"
            numberOfLines={large ? undefined : 1}
          >
            {props.name}
          </NdText>
          {large ? null : time}
        </View>
        {props.line === "" ? null : (
          <NdText
            size="secondary"
            className={cn("mt-px", !props.waiting && "text-nd-muted")}
            numberOfLines={large ? 3 : 1}
          >
            {props.line}
          </NdText>
        )}
        {props.note === undefined ? null : (
          <NdText size="caption" className="text-nd-muted">
            {props.note}
          </NdText>
        )}
        {large ? time : null}
      </View>
    </RowBox>
  );
}

/** The title of a group of rows. */
export function NdSectionTitle(props: {
  readonly children: string;
  /** The first of its page needs less room above it. */
  readonly first?: boolean;
}) {
  return (
    <NdText
      size="secondary"
      accessibilityRole="header"
      className="text-nd-faint"
      style={{
        paddingTop: props.first ? 6 : 22,
        paddingBottom: 6,
        paddingHorizontal: ND.gutter,
      }}
    >
      {props.children}
    </NdText>
  );
}
