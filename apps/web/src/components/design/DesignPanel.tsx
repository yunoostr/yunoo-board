import {
  AuthOrchestrationOperateScope,
  DESIGN_FORMAT,
  type DesignTarget,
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
import type { ComposerThreadTarget } from "~/composerDraftStore";
import { useEnvironmentScopeDenied } from "~/state/session";

import { useDesignReview } from "./comments/useDesignReview";
import { DesignBotsProvider } from "./cursor/DesignBots";
import type { DesignAvailability } from "@yunoo/client-runtime/state/design-availability";
import { type DesignConversation, DesignConversationContext } from "./designConversation";
import { DesignEditor, type DesignEditorProps } from "./DesignEditor";
import { DesignHistoryBanner, DesignHistoryButton, DesignHistoryPanel } from "./DesignHistory";
import { designOf } from "./messages/designElementsToSend";
import { useCanPointAtElements } from "./messages/useCanPointAtElements";
import { DesignPageContext, useOpenedDesignPage } from "./designPage";
import { DesignFontFilesContext, useDesignFontFiles } from "./fonts/useDesignFontFiles";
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
  /** The message being written beside it. */
  readonly draftTarget: ComposerThreadTarget;
  /** Null where there is no thread to ask in. */
  readonly conversation: DesignConversation | null;
}

export function DesignPanel({
  environmentId,
  state,
  threadId,
  projectId,
  threadStarted,
  draftTarget,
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
        target={designOf(projectId, threadId)}
        threadId={threadId}
        threadStarted={threadStarted}
        draftTarget={draftTarget}
      />
    </DesignConversationContext>
  );
}

function OpenDesign({
  target,
  threadId,
  threadStarted,
  draftTarget,
  ...props
}: Omit<DesignEditorProps, "design" | "readOnly"> &
  Pick<DesignPanelProps, "threadId" | "threadStarted" | "draftTarget"> & {
    readonly target: DesignTarget;
  }) {
  const gt = useGT();
  const { environmentId, fileKey } = props;
  const live = useDesignFile(environmentId, target, fileKey);
  const { isKnown, shownId, show } = useOpenedDesignPage({
    environmentId,
    target,
    threadId,
    threadStarted,
    fileKey,
    elements: live.elements,
  });
  const design = isKnown ? live : { ...live, file: null, elements: null };
  const page = { shownId, show };
  const history = useDesignHistory({ environmentId, target, page, design });
  const review = useDesignReview({
    environmentId,
    target,
    design,
    isCovered: history.isOpen,
    onOpen: () => history.toggle(false),
  });
  const shown = history.isPast ? history.shown : (review.past ?? design);
  const fonts = useDesignFontFiles(environmentId, target, shown.elements, review.pictured);
  const hasVersions = useDesignVersionsKnown(environmentId);
  const readOnly = useEnvironmentScopeDenied(props.environmentId, AuthOrchestrationOperateScope);
  const canPointAt = useCanPointAtElements({
    environmentId,
    threadId,
    threadStarted,
    draftTarget,
  });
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
    <DesignPageContext value={page}>
      <DesignBotsProvider
        environmentId={environmentId}
        fileKey={fileKey}
        // A bot draws in the present, not in the version that is shown.
        elements={history.isPast || review.past !== null ? null : design.elements}
      >
        <DesignFontFilesContext value={fonts}>
          <DesignEditor
            {...props}
            design={shown}
            review={review}
            readOnly={readOnly}
            messages={{
              design: target,
              threadId,
              draftTarget,
              canPointAt: canPointAt && !readOnly,
            }}
            history={
              hasVersions
                ? {
                    button: <DesignHistoryButton history={history} />,
                    isLooking: history.looking !== null || review.wantsBefore,
                    onLeave: () => {
                      history.lookAt(null);
                      review.showBefore(false);
                    },
                    onClose: () => {
                      history.toggle(false);
                      review.close();
                    },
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
        </DesignFontFilesContext>
      </DesignBotsProvider>
    </DesignPageContext>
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
