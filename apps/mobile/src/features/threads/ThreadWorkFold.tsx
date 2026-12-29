import type { ThreadWorkFold } from "@yunoo/client-runtime/work-log/arrange-thread-feed";
import type { EnvironmentId, RunId, ThreadId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Pressable, View, type ColorValue } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import type { deriveThreadWorkLogSizing } from "../../lib/layout";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { TURN_FOLD_HEIGHT } from "./thread-feed-item-size";
import { ThreadDisclosureChevron } from "./thread-work-log";

interface WorkFoldProps {
  readonly fold: ThreadWorkFold;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onToggle: (runId: RunId) => void;
}

/** Loads the turn's work the server left out, once the fold opens. */
function useDeferredWork({ fold, environmentId, threadId, onToggle }: WorkFoldProps) {
  const loadWork = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const anchorsKey = fold.deferredWorkItemIds?.join("\n") ?? "";
  const [failed, setFailed] = useState(false);
  const load = () => {
    if (!anchorsKey) return;
    void Promise.all(
      anchorsKey
        .split("\n")
        .map((workAnchorId) => loadWork({ environmentId, input: { threadId, workAnchorId } })),
    ).then((results) =>
      setFailed(
        results.some((result) => result._tag === "Failure" || result.value._tag === "error"),
      ),
    );
  };
  const loadOnExpand = useEffectEvent(load);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- Restored expanded folds load their deferred server history on mount.
  useEffect(() => {
    if (fold.expanded && anchorsKey && environmentId && threadId) loadOnExpand();
  }, [fold.expanded, anchorsKey, environmentId, threadId]);
  const error = anchorsKey !== "" && failed;
  return {
    error,
    loading: fold.expanded && anchorsKey !== "" && !failed,
    toggle: () => {
      setFailed(false);
      if (error && fold.expanded) load();
      else onToggle(fold.runId);
    },
  };
}

function WorkSkeleton() {
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      className="gap-2 px-1 pb-2"
    >
      {(["40%", "60%", "33%"] as const).map((width) => (
        <View key={width} className="flex-row items-center gap-2">
          <View className="size-3 rounded bg-subtle-strong" />
          <View className="h-2.5 rounded-full bg-subtle-strong" style={{ width }} />
        </View>
      ))}
    </View>
  );
}

/** A turn's work where no reply can carry it. */
export function RunFoldButton({
  rowSizing,
  iconColor,
  ...props
}: WorkFoldProps & {
  readonly rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  readonly iconColor: ColorValue;
}) {
  const gt = useGT();
  const { fold } = props;
  const { error, loading, toggle } = useDeferredWork(props);

  return (
    <View className="min-w-0 flex-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: fold.expanded, busy: loading }}
        onPress={toggle}
        hitSlop={4}
        className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2"
        style={{ minHeight: Math.max(TURN_FOLD_HEIGHT - 3.5, rowSizing.estimatedRowHeight) }}
      >
        <Text
          key={rowSizing.textSizeKey}
          numberOfLines={1}
          className="shrink font-yunoo-medium text-sm tabular-nums text-foreground-muted"
        >
          {fold.label}
          {error ? ` · ${gt`Couldn't load work. Tap to retry.`}` : ""}
        </Text>
        <ThreadDisclosureChevron
          expanded={fold.expanded}
          collapsedDirection="right"
          size={15}
          tintColor={iconColor}
        />
      </Pressable>
      {loading ? <WorkSkeleton /> : null}
    </View>
  );
}

/** Ends a reply's line of actions with the work that led to it. Fills a line of its own once open. */
export function ReplyWorkToggle(
  props: WorkFoldProps & {
    /** Other actions come before it on the line. */
    readonly separated: boolean;
  },
) {
  const gt = useGT();
  const { fold } = props;
  const { error, loading, toggle } = useDeferredWork(props);
  const labelled = fold.stopped === true || fold.expanded;
  return (
    <>
      <View className="max-w-full shrink flex-row items-center gap-1">
        {props.separated ? (
          <Text accessible={false} className="text-xs text-foreground-secondary">
            ·
          </Text>
        ) : null}
        {labelled ? (
          <>
            <Text className="shrink font-yunoo-medium text-xs tabular-nums text-foreground-secondary">
              {fold.label}
            </Text>
            <Text accessible={false} className="text-xs text-foreground-secondary">
              ·
            </Text>
          </>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityHint={fold.label}
          accessibilityState={{ expanded: fold.expanded, busy: loading }}
          onPress={toggle}
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 12 }}
          className="min-h-7 shrink justify-center active:opacity-70"
        >
          <Text className="font-yunoo-medium text-xs text-foreground-secondary">
            {error
              ? gt`Couldn't load work. Tap to retry.`
              : fold.expanded
                ? gt`Hide the work`
                : gt`See the work`}
          </Text>
        </Pressable>
      </View>
      {loading ? (
        <View className="w-full pt-2">
          <WorkSkeleton />
        </View>
      ) : null}
    </>
  );
}
