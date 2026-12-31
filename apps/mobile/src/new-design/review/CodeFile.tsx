import { useGT } from "gt-react-native";
import { View } from "react-native";

import type { ReviewRenderableFile } from "../../features/review/reviewModel";
import { TITLE_MAX_SCALE } from "../NdHeader";
import { NdPageActions, NdPill } from "../NdPill";
import { NdText } from "../NdText";

export const changedFileName = (path: string) => path.split("/").at(-1) ?? path;

/** Lines added and removed. Nothing is said about a side that has none. */
export function LineCounts(props: {
  readonly additions: number;
  readonly deletions: number;
  readonly size?: "secondary" | "caption";
}) {
  const { additions, deletions, size = "secondary" } = props;
  return (
    <View className="shrink-0 flex-row" style={{ gap: 6 }}>
      {additions > 0 ? (
        <NdText size={size} className="tabular-nums text-nd-positive">
          +{additions.toLocaleString()}
        </NdText>
      ) : null}
      {deletions > 0 ? (
        <NdText size={size} className="tabular-nums text-nd-negative">
          −{deletions.toLocaleString()}
        </NdText>
      ) : null}
    </View>
  );
}

/** The header of a file being read: its name, its place among the others and its size. */
export function CodeFileTitle(props: {
  readonly file: Pick<ReviewRenderableFile, "path" | "additions" | "deletions">;
  readonly position: number;
  readonly total: number;
}) {
  const gt = useGT();
  const { file, position, total } = props;
  return (
    <View className="min-w-0 shrink">
      <NdText
        accessibilityRole="header"
        weight="semibold"
        maxFontSizeMultiplier={TITLE_MAX_SCALE}
        numberOfLines={1}
        ellipsizeMode="middle"
      >
        {changedFileName(file.path)}
      </NdText>
      <View className="flex-row items-center" style={{ gap: 8 }}>
        <NdText
          size="caption"
          className="shrink text-nd-muted"
          maxFontSizeMultiplier={TITLE_MAX_SCALE}
          numberOfLines={1}
        >
          {gt({
            context: "place of a file among the changed files",
          })`${{ position }} of ${{ total }}`}
        </NdText>
        <LineCounts additions={file.additions} deletions={file.deletions} size="caption" />
      </View>
    </View>
  );
}

/** The foot of a file being read: on to the next one, or back when it was the last. */
export function CodeFileActions(props: {
  /** Whether the host remembers what was read. */
  readonly canMarkRead: boolean;
  readonly hasNext: boolean;
  readonly loading: boolean;
  readonly onNext: () => void;
}) {
  const gt = useGT();
  const { canMarkRead, hasNext } = props;
  return (
    <NdPageActions>
      <NdPill
        className="flex-1"
        label={
          hasNext
            ? canMarkRead
              ? gt({ context: "marks the file as read and opens the next one" })`Read, next file`
              : gt`Next file`
            : canMarkRead
              ? gt({ context: "marks the last file as read" })`All read`
              : gt({ context: "button that leaves the last file" })`Done`
        }
        busy={props.loading}
        onPress={props.onNext}
      />
    </NdPageActions>
  );
}
