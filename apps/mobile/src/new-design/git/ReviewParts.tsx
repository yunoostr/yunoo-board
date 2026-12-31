import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import type { ReviewSectionItem } from "../../features/review/reviewModel";
import { ND } from "../metrics";
import { TITLE_MAX_SCALE } from "../NdHeader";
import { NdIcon } from "../NdIcon";
import { NdText } from "../NdText";

/** What a set of changes is called. The server names the ones of a branch, in English only. */
export function useReviewSectionName(section: ReviewSectionItem | null): string {
  const gt = useGT();
  switch (section?.kind) {
    case undefined:
      return gt`Review changes`;
    case "branch-range":
      return gt({ context: "diff section: branch changes" })`Changes`;
    case "working-tree":
      return gt({ context: "diff section: working tree" })`Uncommitted`;
    case "turn":
      return section?.title ?? "";
  }
}

/** The name of the changes, with how many lines they add and remove under it. */
export function ReviewTitle(props: {
  readonly title: string;
  readonly repository: string | undefined;
  readonly additions: string | null;
  readonly deletions: string | null;
  readonly comments: string | null;
}) {
  const parts = [
    { key: "repository", text: props.repository, className: "shrink text-nd-muted" },
    { key: "additions", text: props.additions, className: "tabular-nums text-nd-positive" },
    { key: "deletions", text: props.deletions, className: "tabular-nums text-nd-negative" },
    { key: "comments", text: props.comments, className: "shrink text-nd-muted" },
  ].filter((part) => Boolean(part.text));
  return (
    <View className="min-w-0 shrink">
      <NdText
        accessibilityRole="header"
        weight="semibold"
        maxFontSizeMultiplier={TITLE_MAX_SCALE}
        numberOfLines={1}
      >
        {props.title}
      </NdText>
      {parts.length === 0 ? null : (
        <View className="flex-row items-center" style={{ gap: 8 }}>
          {parts.map((part) => (
            <NdText
              key={part.key}
              size="caption"
              className={part.className}
              maxFontSizeMultiplier={TITLE_MAX_SCALE}
              numberOfLines={1}
            >
              {part.text}
            </NdText>
          ))}
        </View>
      )}
    </View>
  );
}

/** Something to know about the changes, above them. */
export function ReviewNote(props: {
  readonly title?: string;
  readonly detail: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <View style={{ gap: 4, paddingHorizontal: ND.gutter, paddingVertical: 10 }}>
      {props.title === undefined ? null : <NdText weight="medium">{props.title}</NdText>}
      <NdText size="secondary" className="text-nd-muted">
        {props.detail}
      </NdText>
      {props.children}
    </View>
  );
}

/** In place of the changes: they are loading, or there are none. */
export function ReviewState(props: {
  readonly loading?: boolean;
  readonly title?: string;
  readonly detail: string;
}) {
  return (
    <View
      className="items-center"
      style={{ gap: 6, paddingHorizontal: ND.gutter, paddingVertical: 48 }}
    >
      {props.loading ? (
        <AppActivityIndicator colorClassName="accent-nd-muted" accessibilityLabel={props.detail} />
      ) : (
        <>
          {props.title === undefined ? null : (
            <NdText weight="medium" className="text-center">
              {props.title}
            </NdText>
          )}
          <NdText className="text-center text-nd-muted">{props.detail}</NdText>
        </>
      )}
    </View>
  );
}

/** Over the changes while lines are being chosen: what to do next, and a way out. */
export function ReviewSelectionBar(props: {
  readonly title: string;
  /** Null until both ends are chosen. */
  readonly onOpenComment: (() => void) | null;
  readonly onClear: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { onOpenComment } = props;
  const box = {
    minHeight: ND.button,
    borderRadius: ND.button / 2,
    paddingHorizontal: 18,
    paddingVertical: 8,
  };
  return (
    <View
      pointerEvents="box-none"
      className="absolute inset-x-0 flex-row items-center"
      style={{
        gap: 10,
        bottom: Math.max(insets.bottom, 10) + 4,
        paddingHorizontal: ND.bubbleGutter,
      }}
    >
      {onOpenComment ? (
        <Pressable
          accessibilityRole="button"
          onPress={onOpenComment}
          className="min-w-0 flex-1 items-center justify-center bg-nd-strong active:opacity-55"
          style={box}
        >
          <NdText weight="medium" className="text-center text-nd-strong-text">
            {props.title}
          </NdText>
        </Pressable>
      ) : (
        <View
          accessibilityLiveRegion="polite"
          className="min-w-0 flex-1 items-center justify-center bg-nd-fill"
          style={box}
        >
          <NdText weight="medium" className="text-center text-nd-fill-text">
            {props.title}
          </NdText>
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Clear selection`}
        onPress={props.onClear}
        className="items-center justify-center rounded-full bg-nd-fill active:opacity-55"
        style={{ width: ND.button, height: ND.button }}
      >
        <NdIcon name="xmark" tintColorClassName="accent-nd-fill-text" />
      </Pressable>
    </View>
  );
}
