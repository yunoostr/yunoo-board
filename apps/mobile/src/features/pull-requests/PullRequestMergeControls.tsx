import * as Dialog from "../../components/ui/Dialog";
import type { PullRequestDetail } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SplitButton } from "../../components/ui/SplitButton";
import { MERGE_METHODS } from "./pullRequestActions";
import { pullRequestStackMergeLabel } from "./pullRequestStack";
import type { PullRequestParams } from "./usePullRequestDiff";
import { PullRequestGlyph } from "./pullRequestGlyphs";
import { usePullRequestMerge, type MergeAction } from "./usePullRequestMerge";
import type { PullRequestStackState } from "./usePullRequestStack";

export function PullRequestMergeControls(props: {
  readonly pr: PullRequestDetail;
  readonly params: PullRequestParams;
  readonly stack: PullRequestStackState;
}) {
  const { pr, stack } = props;
  const gt = useGT();
  const m = useMessages();
  const merge = usePullRequestMerge(props);
  const { status, label, reason, scope, methods, method, canMerge, canAutoMerge } = merge;
  const { autoAction, checkingStack, busy, stateAction } = merge;
  const confirm = (action: MergeAction) => {
    const { title, message, confirmLabel, shownHeadSha } = merge.confirmation(action);
    Dialog.alert(title, message, [
      { text: gt`Cancel`, style: "cancel" },
      { text: confirmLabel, onPress: () => void merge.perform(action, shownHeadSha) },
    ]);
  };
  return (
    <View className="gap-2 border-t border-border-subtle p-3">
      <SplitButton
        label={
          busy || stateAction.busy
            ? gt`Working…`
            : !merge.connected
              ? gt`Reconnect to merge`
              : (status?.label ?? label)
        }
        accessibilityLabel={
          status
            ? status.label
            : scope
              ? pullRequestStackMergeLabel(label, scope.layers.length, pr.number, m)
              : label
        }
        icon={status?.icon ?? PullRequestGlyph.merged}
        disabled={status?.action ? stateAction.busy : !canMerge || status !== null}
        loading={busy || stateAction.busy || (!status?.action && checkingStack)}
        onPress={() =>
          status?.action ? void stateAction.perform(status.action) : confirm("merge")
        }
        menuTitle={gt`Merge options`}
        actions={
          status?.final
            ? []
            : [
                ...methods.map((id) => ({
                  id,
                  title: m(MERGE_METHODS[id].title),
                  state: id === method ? ("on" as const) : ("off" as const),
                  attributes: { disabled: !canMerge && !canAutoMerge },
                })),
                ...(canAutoMerge
                  ? [
                      {
                        id: autoAction,
                        title: pr.autoMergeEnabled ? gt`Disable auto-merge` : gt`Enable auto-merge`,
                        image: "clock",
                      },
                    ]
                  : []),
              ]
        }
        onPressAction={(id) => {
          const selected = methods.find((method) => method === id);
          if (selected) merge.selectMethod(selected);
          else if (id === autoAction && canAutoMerge) confirm(autoAction);
        }}
      />
      {merge.connected && !status && reason ? (
        <Text className="px-1 text-xs text-foreground-muted">{reason}</Text>
      ) : null}
      {stack.error && stack.supportsStackActions ? (
        <Button label={gt`Retry stack lookup`} tone="text" onPress={stack.refresh} />
      ) : null}
    </View>
  );
}
