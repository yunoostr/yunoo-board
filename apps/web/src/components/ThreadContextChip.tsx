import { scopeProjectRef } from "@yunoo/client-runtime/environment";
import type { ThreadContextRecord, ProjectId } from "@yunoo/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { MessagesSquareIcon } from "~/icons";
import { useGT } from "gt-react";

import type { writtenLinkAttributes } from "~/lib/writtenLink";
import { resolveThreadOpenRoute } from "~/lib/sideChatPane";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useProject, useThreadShell } from "~/state/entities";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { ContextChip, ContextChipLabel } from "./ContextChip";
import { ProjectFavicon } from "./ProjectFavicon";
import { ThreadChipHoverCard } from "./ThreadChipHoverCard";
import { LinkBadge } from "./chat/LinkBadge";
import { PreviewCard } from "./ui/preview-card";

export function ThreadContextChip(props: {
  record: Pick<ThreadContextRecord, "environmentId" | "threadId" | "title">;
  projectId?: ProjectId | null;
  copyMarkdown?: string;
  unreadable?: boolean;
  /** Drawn as a link badge, at this place in its message, with what tells how it was written. */
  badge?: { readonly place?: string } & Partial<ReturnType<typeof writtenLinkAttributes>>;
}) {
  const gt = useGT();
  const { environmentId, threadId } = props.record;
  const shell = useThreadShell({ environmentId, threadId });
  const lookup = useEnvironmentQuery(
    shell === null && props.projectId === undefined
      ? orchestrationEnvironment.threadLinkMetadata({
          environmentId,
          input: { threadIds: [threadId] },
        })
      : null,
  );
  const metadata = lookup.data?.[threadId];
  const projectId = shell?.projectId ?? props.projectId ?? metadata?.projectId;
  const project = useProject(projectId ? scopeProjectRef(environmentId, projectId) : null);
  const title = shell?.title?.trim() || metadata?.title.trim() || props.record.title;
  const navigate = useNavigate();
  const link = (
    <Link
      to="/$environmentId/$threadId"
      params={{ environmentId, threadId }}
      onClick={(event) => {
        if (shell?.lineage.sideChat !== true || event.button !== 0) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        // A side chat opens as a tab beside its parent, not as its own page.
        event.preventDefault();
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(
            resolveThreadOpenRoute({ environmentId, threadId }, shell),
          ),
        });
      }}
      draggable={false}
    />
  );
  const icon = project ? (
    <ProjectFavicon project={project} className="size-[1em] self-center" />
  ) : (
    <MessagesSquareIcon />
  );
  const shared = {
    render: link,
    "aria-label": gt`Thread, ${{ title }}`,
    "data-markdown-copy": props.copyMarkdown,
  };
  return (
    <PreviewCard
      trigger={
        props.badge ? (
          <LinkBadge
            {...shared}
            icon={<MessagesSquareIcon className="text-muted-foreground" />}
            name={title}
            {...props.badge}
          />
        ) : (
          <ContextChip
            {...shared}
            kind="thread"
            {...(props.unreadable ? { state: "invalid" as const } : {})}
            className="no-underline"
          >
            {icon}
            <ContextChipLabel>{title}</ContextChipLabel>
          </ContextChip>
        )
      }
    >
      {/* The margins the tooltip popup gives this card everywhere else. */}
      <div className="px-2 py-1">
        <ThreadChipHoverCard
          title={title}
          project={project}
          shell={shell}
          unreadable={props.unreadable === true}
        />
      </div>
    </PreviewCard>
  );
}
