import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { childThreadReport, hasActiveRun } from "@yunoo/client-runtime/state/botStatus";
import type { EnvironmentId, OrchestrationV2Notification, ThreadId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Text, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { useThreadShell } from "../../state/entities";
import { SubagentStopButton } from "./SubagentStopButton";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

/**
 * A thread the bot's main chat started reports back: it finished, waits for you, or failed. Open
 * or Reply takes you to that thread. Any other notice about a child thread shows `fallback`.
 */
export function ChildThreadReportRow(props: {
  readonly environmentId: EnvironmentId;
  readonly parentThreadId: ThreadId;
  readonly childThreadId: ThreadId;
  readonly outcome: OrchestrationV2Notification["outcome"];
  readonly detail: string | undefined;
  readonly fallback: ReactNode;
}) {
  const gt = useGT();
  const open = useOpenLinkedThread();
  const shell = useThreadShell(scopeThreadRef(props.environmentId, props.childThreadId));
  if (shell?.source.spawnedBy?.threadId !== props.parentThreadId) return props.fallback;
  const title = shell.title;
  const report = childThreadReport(props.outcome, shell);
  const waiting = report === "waiting";
  const failed = report === "failed";
  const label =
    report === "waiting"
      ? gt`${{ title }} is waiting for you`
      : report === "waited"
        ? gt`${{ title }} was waiting for you`
        : failed
          ? gt`${{ title }} failed`
          : gt`${{ title }} finished`;
  const detail = props.detail?.trim().split("\n", 1)[0];
  return (
    <View
      testID="child-thread-report"
      className="my-1 flex-row items-center gap-3 rounded-xl border border-border px-3 py-2"
    >
      <SymbolView
        name={
          report === "waiting" || report === "waited"
            ? { ios: "questionmark.bubble", android: "chat_bubble" }
            : failed
              ? { ios: "exclamationmark.circle", android: "error" }
              : { ios: "checkmark.circle", android: "check" }
        }
        size={16}
        weight="medium"
        tintColorClassName={failed ? "accent-adaptive-rose-600-400" : "accent-foreground-muted"}
        type="monochrome"
      />
      <Text numberOfLines={2} className="min-w-0 flex-1 text-sm text-foreground">
        <Text className="font-yunoo-medium">{label}</Text>
        {detail ? <Text className="text-foreground-muted">{` · ${detail}`}</Text> : null}
      </Text>
      <Button
        size="compact"
        tone="secondary"
        label={waiting ? gt`Reply` : gt`Open`}
        onPress={() =>
          open({
            environmentId: String(props.environmentId),
            threadId: String(props.childThreadId),
          })
        }
      />
    </View>
  );
}

/** Stop for a thread the chat started, while it runs. */
export function ChildThreadStop(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const shell = useThreadShell(scopeThreadRef(props.environmentId, props.threadId));
  if (shell === null || !hasActiveRun(shell)) return null;
  return (
    <SubagentStopButton
      environmentId={props.environmentId}
      subagent={null}
      label={shell.title}
      stopTarget={{ kind: "thread", input: { threadId: props.threadId } }}
    />
  );
}
