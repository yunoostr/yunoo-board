import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { NativeChildWorkSheet } from "../../features/threads/NativeChildWorkSheet";
import { useSubagentStop } from "../../features/threads/SubagentStopButton";
import { useThreadSubagentsOverview } from "../../features/threads/useThreadSubagents";
import { useThreadShell } from "../../state/entities";
import { NdPill } from "../NdPill";
import { NdText } from "../NdText";
import { useBotName } from "./useBotName";

type SubagentThread = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

/** At the foot of a subagent one can only read, in place of the message field. */
export function SubagentFoot(props: {
  readonly thread: SubagentThread;
  readonly parentThreadId: ThreadId | null;
  /** Set for providers whose children yunoo reads on demand instead of streaming. */
  readonly inspect: SubagentThread | null;
}) {
  const gt = useGT();
  const { thread, parentThreadId, inspect } = props;
  const [inspecting, setInspecting] = useState(false);
  return (
    <View className="py-1" style={{ gap: 14 }}>
      {parentThreadId === null ? (
        <Note name={null} />
      ) : (
        <ParentNote environmentId={thread.environmentId} threadId={parentThreadId} />
      )}
      {parentThreadId === null ? null : (
        <StopSubagent thread={thread} parentThreadId={parentThreadId} />
      )}
      {inspect ? (
        <NdPill
          label={gt({ context: "noun, opens the subagent's work log" })`Work`}
          onPress={() => setInspecting(true)}
        />
      ) : null}
      {inspect && inspecting ? (
        <NativeChildWorkSheet {...inspect} onClose={() => setInspecting(false)} />
      ) : null}
    </View>
  );
}

function ParentNote(parent: SubagentThread) {
  const shell = useThreadShell(scopeThreadRef(parent.environmentId, parent.threadId));
  return <Note name={useBotName(parent.environmentId, shell?.source.botId)} />;
}

function Note(props: { readonly name: string | null }) {
  const gt = useGT();
  return (
    <NdText size="secondary" className="text-center text-nd-muted">
      {props.name === null
        ? gt`You can read along, it takes no messages.`
        : gt`You can read along, ${{ name: props.name }} answers it.`}
    </NdText>
  );
}

function StopSubagent(props: {
  readonly thread: SubagentThread;
  readonly parentThreadId: ThreadId;
}) {
  const gt = useGT();
  const { environmentId, threadId } = props.thread;
  const { overview } = useThreadSubagentsOverview({
    environmentId,
    threadId: props.parentThreadId,
  });
  const row = overview.rows.find((candidate) => candidate.childThreadId === threadId);
  const stop = useSubagentStop({
    environmentId,
    subagent: row?.rawSubagent ?? row?.subagent ?? null,
    childThreadId: threadId,
    childShell: row?.childShell ?? null,
    active: row?.active ?? false,
    stopTarget: row?.stopTarget ?? null,
  });
  if (stop === null) return null;
  return (
    <NdPill label={gt({ context: "verb, button" })`Stop`} busy={stop.busy} onPress={stop.ask} />
  );
}
