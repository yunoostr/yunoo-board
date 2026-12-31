import { scopeProjectRef } from "@yunoo/client-runtime/environment";
import type { BotMessage, EnvironmentId, ProjectId, ThreadId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useCloseChatSheet } from "../../new-design/chat/chatContext";
import { useProject } from "../../state/entities";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

export function RowLink(props: { readonly label: string; readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="link"
      onPress={props.onPress}
      className="min-h-[44px] justify-center self-start active:opacity-70"
    >
      <AppText className="font-yunoo-medium text-sm text-foreground-muted underline">
        {props.label}
      </AppText>
    </Pressable>
  );
}

function MailProject(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const project = useProject(scopeProjectRef(props.environmentId, props.projectId));
  return project === null ? null : (
    <View className="min-h-[44px] justify-center">
      <AppText className="text-sm text-foreground-muted">{project.title}</AppText>
    </View>
  );
}

/**
 * The full text a bot wrote, set apart from the person's own words, and what it links to. With
 * `subject`, the line above already opened a frame around it and showed no subject.
 */
export function BotMailText(props: {
  readonly links: BotMessage["links"];
  readonly senderName: string;
  /** The person wrote it in place of that bot. */
  readonly fromOwner: boolean;
  readonly senderThreadId: ThreadId | null;
  readonly environmentId: EnvironmentId;
  readonly subject?: string;
  /** The body, drawn as its screen draws text. */
  readonly children: ReactNode;
}) {
  const { environmentId, links, senderName, senderThreadId, subject } = props;
  const gt = useGT();
  const openPullRequest = useOpenPullRequest();
  const openThread = useOpenLinkedThread();
  const closeSheet = useCloseChatSheet();
  const { projectId, pullRequestUrl, threadId } = links;
  return (
    <View className="gap-1 pt-1">
      <View className={cn(subject === undefined && "border-l-2 border-border pl-3")}>
        <View className={subject === undefined ? "pb-1" : "pb-2"}>
          <AppText className="text-xs text-foreground-muted">
            {props.fromOwner
              ? gt`Written by you, in place of ${{ name: senderName }}`
              : gt`Written by ${{ name: senderName }}, not by you`}
          </AppText>
          {subject === undefined ? null : (
            <AppText className="text-xs text-foreground-muted">
              {gt({ context: "subject of a message between bots" })`Subject: ${{ subject }}`}
            </AppText>
          )}
        </View>
        {props.children}
      </View>
      <View className="flex-row flex-wrap gap-x-4">
        {senderThreadId === null ? null : (
          <RowLink
            label={gt`Open ${{ name: senderName }}'s task`}
            onPress={() =>
              closeSheet(() => openThread({ environmentId, threadId: senderThreadId }))
            }
          />
        )}
        {threadId === undefined || threadId === senderThreadId ? null : (
          <RowLink
            label={gt`Open linked thread`}
            onPress={() => closeSheet(() => openThread({ environmentId, threadId }))}
          />
        )}
        {pullRequestUrl === undefined ? null : (
          <RowLink
            label={gt`Pull request`}
            onPress={() => closeSheet(() => void openPullRequest(pullRequestUrl))}
          />
        )}
        {projectId === undefined ? null : (
          <MailProject environmentId={environmentId} projectId={projectId} />
        )}
      </View>
    </View>
  );
}
