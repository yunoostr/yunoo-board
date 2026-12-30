import { useState } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";

import type { UsageChartDay } from "../../features/usage/usageChartData";
import { useProviderColors } from "../../features/usage/usageProviders";
import { ND } from "../metrics";
import { NdText } from "../NdText";
import { axisTicks, barAt, stepBar } from "./usage-view";

const HEIGHT = 168;
const GAP = 2;

/** One bar a day, its services on top of one another. The day under the finger stands out. */
export function UsageBars(props: {
  readonly days: readonly UsageChartDay[];
  /** The day being read. */
  readonly selected: number | null;
  /** A finger slides over the bars; null once it lifts. */
  readonly onRead: (index: number | null) => void;
  /** A day touched, or reached with a screen reader; null when it is touched again. */
  readonly onChoose: (index: number | null) => void;
  readonly label: string;
  /** What a screen reader says of the day being read, or of the period. */
  readonly value: string;
  readonly axisLabel: (day: string) => string;
}) {
  const colors = useProviderColors();
  const { days, selected, onRead, onChoose } = props;
  const [width, setWidth] = useState(0);
  const count = days.length;
  const max = days.reduce((peak, day) => Math.max(peak, day.total), 0);
  const ticks = axisTicks(count);
  const everyDay = ticks.length === count;

  // Only a sideways move reads the days: the page still scrolls from here.
  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
  const slide = Gesture.Pan()
    .runOnJS(true)
    .activeOffsetX([-6, 6])
    .failOffsetY([-12, 12])
    .onStart((event) => onRead(barAt(event.x, width, count)))
    .onUpdate((event) => onRead(barAt(event.x, width, count)))
    .onFinalize(() => onRead(null));
  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Tap is a gesture factory, not a React component.
  const touch = Gesture.Tap()
    .runOnJS(true)
    .maxDuration(1500)
    .onEnd((event, success) => {
      const index = barAt(event.x, width, count);
      if (success) onChoose(index === selected ? null : index);
    });
  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Race is a gesture factory, not a React component.
  const gesture = Gesture.Race(slide, touch);

  return (
    <View style={{ paddingHorizontal: ND.gutter }}>
      <GestureDetector gesture={gesture}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={props.label}
          accessibilityValue={{ text: props.value }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={({ nativeEvent }) =>
            onChoose(stepBar(selected, nativeEvent.actionName === "increment" ? 1 : -1, count))
          }
          collapsable={false}
          className="flex-row items-end"
          style={{ height: HEIGHT, gap: count > 60 ? 1 : GAP }}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        >
          {days.map((day, index) => {
            const drawn = day.values.filter((entry) => entry.value > 0);
            // The stack is as tall as its total; what separates its parts is taken from them.
            const height = max === 0 ? 0 : (day.total / max) * HEIGHT;
            return (
              // Bottom first, as the services are listed.
              <View
                key={day.day}
                className="flex-1 flex-col-reverse self-stretch"
                style={{ opacity: selected === null || selected === index ? 1 : 0.3 }}
              >
                <View
                  className="flex-col-reverse overflow-hidden"
                  style={{
                    height: height > 0 ? Math.max(height, 2) : 0,
                    gap: height > 12 ? GAP : 0,
                    borderTopLeftRadius: 3,
                    borderTopRightRadius: 3,
                  }}
                >
                  {drawn.map((entry) => (
                    <View
                      key={entry.provider}
                      style={{
                        flexGrow: entry.value / day.total,
                        flexBasis: 0,
                        backgroundColor: colors[entry.provider],
                      }}
                    />
                  ))}
                </View>
              </View>
            );
          })}
        </View>
      </GestureDetector>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="flex-row justify-between"
        style={{ paddingTop: 8, paddingBottom: 14 }}
      >
        {ticks.map((index) => (
          <NdText
            key={index}
            size="note"
            maxFontSizeMultiplier={1.6}
            className={everyDay ? "flex-1 text-center text-nd-faint" : "text-nd-faint"}
          >
            {props.axisLabel(days[index]!.day)}
          </NdText>
        ))}
      </View>
    </View>
  );
}
