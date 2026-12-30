import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { cn } from "../lib/cn";
import { ND } from "./metrics";
import { NdText } from "./NdText";

/** A few choices on one line, each as wide as the others; the chosen one sits on a fill. */
export function NdSegments<Value extends string>(props: {
  readonly options: ReadonlyArray<{ readonly value: Value; readonly label: string }>;
  readonly selected: Value;
  readonly onSelect: (value: Value) => void;
}) {
  return (
    <View
      accessibilityRole="tablist"
      className="flex-row"
      style={{ gap: 2, paddingHorizontal: ND.bubbleGutter }}
    >
      {props.options.map(({ value, label }) => {
        const selected = value === props.selected;
        return (
          <Pressable
            key={value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => props.onSelect(value)}
            className={cn(
              "min-w-0 flex-1 items-center justify-center active:opacity-55",
              selected && "bg-nd-fill",
            )}
            style={{ minHeight: ND.touch, paddingHorizontal: 12, borderRadius: ND.touch / 2 }}
          >
            <NdText
              weight="medium"
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
              className={selected ? "text-nd-fill-text" : "text-nd-muted"}
            >
              {label}
            </NdText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Drawings to pick one of, `columns` to a line, each as wide as the others. */
export function NdChoiceGrid(props: {
  readonly label: string;
  readonly columns: number;
  /** Between two columns; the lines are always 4 apart. */
  readonly gap?: number;
  readonly children: ReadonlyArray<ReactNode>;
}) {
  const { columns, gap = 4, children } = props;
  const lines = Array.from({ length: Math.ceil(children.length / columns) }, (_, line) =>
    children.slice(line * columns, (line + 1) * columns),
  );
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={props.label}
      style={{ gap: 4, paddingHorizontal: ND.bubbleGutter }}
    >
      {lines.map((line, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- a line is only its place
        <View key={index} className="flex-row" style={{ gap }}>
          {line}
          {Array.from({ length: columns - line.length }, (_, missing) => (
            <View key={`room-${missing}`} className="flex-1" />
          ))}
        </View>
      ))}
    </View>
  );
}

/** One drawing of the grid, on a fill once chosen. Its name is only read out. */
export function NdChoice(props: {
  readonly label: string;
  readonly chosen: boolean;
  readonly height: number;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.chosen }}
      onPress={props.onPress}
      className={cn(
        "min-w-0 flex-1 items-center justify-center active:opacity-55",
        props.chosen && "bg-nd-fill",
      )}
      style={{ minHeight: props.height, borderRadius: ND.bubbleRadius }}
    >
      {props.children}
    </Pressable>
  );
}
