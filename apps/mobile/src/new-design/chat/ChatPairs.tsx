import type { ReactNode } from "react";
import { View } from "react-native";

/** A two-column table as a list: each row says what it is about, then what is said of it. */
export function ChatPairs(props: {
  readonly pairs: ReadonlyArray<readonly [string, string]>;
  /** The table's two titles, which only a screen reader says. */
  readonly heads: readonly [string, string];
  readonly renderText: (markdown: string, part: "term" | "detail") => ReactNode;
}) {
  return (
    <View
      accessibilityRole="list"
      accessibilityLabel={props.heads.filter((head) => head !== "").join(", ")}
      className="gap-2.5 py-3"
    >
      {props.pairs.map(([term, detail], index) => (
        // oxlint-disable-next-line react/no-array-index-key -- rows of one text, which only grows at its end
        <View key={index}>
          {props.renderText(term, "term")}
          {detail === "" ? null : props.renderText(detail, "detail")}
        </View>
      ))}
    </View>
  );
}
