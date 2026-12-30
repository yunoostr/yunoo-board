import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";

import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "~/components/ui/empty";
import { useEnvironmentScopeDenied } from "~/state/session";

import { DesignBotsProvider } from "./cursor/DesignBots";
import type { DesignAvailability } from "./designAvailability";
import { type DesignConversation, DesignConversationContext } from "./designConversation";
import { DesignEditor, type DesignEditorProps } from "./DesignEditor";
import { useDesignFile } from "./useDesignFile";

export interface DesignPanelProps extends Pick<
  DesignEditorProps,
  "maximized" | "onToggleMaximized"
> {
  readonly environmentId: EnvironmentId;
  readonly state: DesignAvailability;
  readonly threadId: ThreadId;
  /** Null for a thread without a project, which has a design of its own. */
  readonly projectId: ProjectId | null;
  /** Before its first message, the server does not know the thread. */
  readonly threadStarted: boolean;
  readonly conversation: DesignConversation;
}

export function DesignPanel({
  environmentId,
  state,
  threadId,
  projectId,
  threadStarted,
  conversation,
  ...layout
}: DesignPanelProps) {
  const gt = useGT();
  if (state === "off") {
    return (
      <DesignNotice
        title={gt`Design is turned off`}
        description={gt`Turn it on in Settings, Labs. What you drew is still there.`}
      />
    );
  }
  if (state === "unsupported") {
    return (
      <DesignNotice
        title={gt`Design needs a newer server`}
        description={gt`Update Yunoo on this machine to open its designs.`}
      />
    );
  }
  if (projectId === null && !threadStarted) {
    return (
      <DesignNotice
        title={gt`Send a first message to draw here`}
        description={gt`Without a project, a design belongs to its thread, which starts with your first message.`}
      />
    );
  }
  const owner = projectId === null ? `thread:${threadId}` : `project:${projectId}`;
  const fileKey = `${environmentId}:${owner}`;
  if (state === "unknown") {
    return (
      <DesignEditor
        key={fileKey}
        {...layout}
        environmentId={environmentId}
        fileKey={fileKey}
        design={null}
        readOnly={false}
      />
    );
  }
  return (
    <DesignConversationContext value={conversation}>
      <OpenDesign
        key={fileKey}
        {...layout}
        environmentId={environmentId}
        fileKey={fileKey}
        target={projectId === null ? { type: "thread", threadId } : { type: "project", projectId }}
      />
    </DesignConversationContext>
  );
}

function OpenDesign({
  target,
  ...props
}: Omit<DesignEditorProps, "design" | "readOnly"> & {
  readonly target: Parameters<typeof useDesignFile>[1];
}) {
  const gt = useGT();
  const design = useDesignFile(props.environmentId, target);
  const readOnly = useEnvironmentScopeDenied(props.environmentId, AuthOrchestrationOperateScope);
  if (design.error !== null) {
    return (
      <DesignNotice
        title={gt`The design could not be opened`}
        description={design.error}
        onRetry={design.refresh}
      />
    );
  }
  return (
    <DesignBotsProvider
      environmentId={props.environmentId}
      fileKey={props.fileKey}
      elements={design.elements}
    >
      <DesignEditor {...props} design={design} readOnly={readOnly} />
    </DesignBotsProvider>
  );
}

function DesignNotice({
  title,
  description,
  onRetry,
}: {
  readonly title: string;
  readonly description: string;
  readonly onRetry?: () => void;
}) {
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {onRetry ? (
        <EmptyContent>
          <Button size="sm" variant="outline" onClick={onRetry}>
            <T>Try again</T>
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}
