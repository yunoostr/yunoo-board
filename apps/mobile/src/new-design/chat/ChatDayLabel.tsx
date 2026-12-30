import { useGT } from "gt-react-native";
import { View } from "react-native";

import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useNowMinuteMs } from "../../lib/clock";
import { NdText } from "../NdText";
import { CHAT } from "./chatMetrics";
import { localDayOf } from "./dayLabels";

/** The day the messages under it were written. */
export function ChatDayLabel({ at }: { readonly at: string }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const now = new Date(useNowMinuteMs());
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const day = localDayOf(at);
  const date = new Date(at);
  const label =
    day === localDayOf(now.getTime())
      ? gt({ context: "the current day, over the messages of a conversation" })`Today`
      : day === localDayOf(yesterday.getTime())
        ? gt({ context: "the day before today, in a list" })`Yesterday`
        : date.toLocaleDateString(locale, {
            weekday: "long",
            day: "numeric",
            month: "long",
            ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
          });
  return (
    <View className="items-center" style={{ paddingBottom: CHAT.turnGap + 2 }}>
      <NdText size="note" className="text-center text-nd-faint">
        {label}
      </NdText>
    </View>
  );
}
