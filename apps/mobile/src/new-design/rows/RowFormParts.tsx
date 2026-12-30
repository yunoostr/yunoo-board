import type { ComponentProps, ReactNode } from "react";
import { View } from "react-native";

import type { ListRowContentProps } from "../../components/ui/ListRowLayout";
import { cn } from "../../lib/cn";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdRowIcon } from "../NdRow";
import { NdText } from "../NdText";
import { useLargeText } from "../useLargeText";

/**
 * How far a section goes past the padding of its page: its rows keep the 16 points they put on
 * each side inside a card, and line up on the page's gutter without one.
 */
const ROW_PADDING = 16;

/** `ListSection` in the row form: a title in faint text over rows that lie on the page. */
export function RowFormSection(props: {
  readonly title?: string;
  readonly titleIcon?: ReactNode;
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
  readonly footer?: string;
}) {
  return (
    <View>
      {props.title ? (
        <View className="flex-row items-center justify-between gap-3" style={{ paddingBottom: 6 }}>
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            {props.titleIcon}
            <NdText size="secondary" accessibilityRole="header" className="shrink text-nd-faint">
              {props.title}
            </NdText>
          </View>
          {props.trailing}
        </View>
      ) : null}
      <View style={{ marginHorizontal: -ROW_PADDING }}>{props.children}</View>
      {props.footer ? <RowFormNote className="pt-1.5">{props.footer}</RowFormNote> : null}
    </View>
  );
}

/** A sentence under or between the rows. */
export function RowFormNote(props: ComponentProps<typeof NdText>) {
  return <NdText size="secondary" {...props} className={cn("text-nd-muted", props.className)} />;
}

/** `ListRowLayout` in the row form. The enclosing row owns the touch and what is read aloud. */
export function RowFormLayout(
  props: ListRowContentProps & {
    readonly accessory?: ReactNode;
    readonly tone?: "default" | "danger";
  },
) {
  const large = useLargeText();
  const { icon, leading, description, detail } = props;
  const danger = props.tone === "danger";
  const value = detail ? (
    <NdText
      size="secondary"
      className={cn("text-nd-faint", !large && "shrink text-right")}
      style={large ? undefined : { maxWidth: "56%" }}
      numberOfLines={large ? undefined : 1}
      ellipsizeMode="middle"
    >
      {detail}
    </NdText>
  ) : null;
  return (
    <View
      className={cn("flex-row items-center", props.disabled && "opacity-40")}
      style={{
        minHeight: description || props.meta ? ND.tallRow : ND.row,
        gap: ND.rowGap,
        paddingHorizontal: ROW_PADDING,
        paddingVertical: 7,
      }}
    >
      {icon ? (
        <NdRowIcon>
          <NdIcon
            name={icon}
            tintColorClassName={danger ? "accent-nd-negative" : "accent-nd-muted"}
          />
        </NdRowIcon>
      ) : leading ? (
        <NdRowIcon>{leading}</NdRowIcon>
      ) : null}
      <View className="min-w-0 flex-1">
        <NdText className={danger ? "text-nd-negative" : undefined}>{props.label}</NdText>
        {description ? (
          <NdText size="secondary" className="mt-px text-nd-muted">
            {description}
          </NdText>
        ) : null}
        {props.meta}
        {large ? value : null}
      </View>
      {large ? null : value}
      {props.accessory}
    </View>
  );
}

/** What ends a row that opens a page. */
export function RowFormChevron() {
  return (
    <View style={{ marginLeft: -6, marginRight: -4 }}>
      <NdIcon name="chevron.right" size={ND.smallIcon} tintColorClassName="accent-nd-faint" />
    </View>
  );
}
