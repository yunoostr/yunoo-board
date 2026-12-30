import {
  AuthOrchestrationOperateScope,
  DESIGN_FORMAT,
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
import { DesignHistoryBanner, DesignHistoryButton, DesignHistoryPanel } from "./DesignHistory";
import { useDesignFile } from "./useDesignFile";
import { useDesignHistory, useDesignVersionsKnown } from "./useDesignHistory";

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
  /** Null where there is no thread to ask in. */
  readonly conversation: DesignConversation | null;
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
        history={{ button: <DesignHistoryButton history={null} />, isLooking: false }}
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
  const { environmentId, fileKey } = props;
  const design = useDesignFile(environmentId, target, fileKey);
  const history = useDesignHistory({ environmentId, target, fileKey, design });
  const hasVersions = useDesignVersionsKnown(environmentId);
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
      environmentId={environmentId}
      fileKey={fileKey}
      // A bot draws in the present, not in the version that is shown.
      elements={history.isPast ? null : design.elements}
    >
      <DesignEditor
        {...props}
        design={history.shown}
        readOnly={readOnly}
        history={
          hasVersions
            ? {
                button: <DesignHistoryButton history={history} />,
                isLooking: history.looking !== null,
                banner:
                  history.isPast && history.looking !== null ? (
                    <DesignHistoryBanner version={history.looking} />
                  ) : undefined,
                panel: history.isOpen ? (
                  <DesignHistoryPanel
                    history={history}
                    environmentId={environmentId}
                    readOnly={readOnly}
                    isNewer={design.file !== null && design.file.format > DESIGN_FORMAT}
                  />
                ) : undefined,
              }
            : undefined
        }
      />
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
