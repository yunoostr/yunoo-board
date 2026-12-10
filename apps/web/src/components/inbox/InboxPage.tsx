import { useNavigate } from "@tanstack/react-router";
import type { InboxItem } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { usePrimaryBots } from "~/state/bots";
import { useProjects } from "~/state/entities";
import { inboxEnvironment, usePrimaryInbox } from "~/state/inbox";
import { useAtomCommand } from "~/state/use-atom-command";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { InboxDetail } from "./InboxDetail";
import { InboxList } from "./InboxList";
import { groupInboxItems, selectedInboxItem } from "./inbox.logic";

export function InboxPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, items, loaded } = usePrimaryInbox();
  const { bots } = usePrimaryBots();
  const projects = useProjects();
  const markRead = useAtomCommand(inboxEnvironment.markRead);
  const [selectedId, setSelectedId] = useState<InboxItem["id"] | null>(null);
  const groups = groupInboxItems(items);
  const selected = selectedInboxItem(groups, selectedId);
  const botFor = (item: InboxItem) => bots.find((bot) => bot.id === item.botId);
  const projectTitleFor = (item: InboxItem) =>
    projects.find((project) => project.id === item.projectId)?.title ?? null;

  const [lastShown, setLastShown] = useState<InboxItem | null>(null);
  const [sentId, setSentId] = useState<InboxItem["id"] | null>(null);
  const [answeredElsewhere, setAnsweredElsewhere] = useState<InboxItem | null>(null);
  if (
    lastShown !== null &&
    (lastShown.kind === "question" || lastShown.kind === "approval") &&
    lastShown.id !== selected?.id &&
    lastShown.id !== sentId &&
    answeredElsewhere === null &&
    !items.some((item) => item.id === lastShown.id)
  ) {
    setAnsweredElsewhere(lastShown);
  }
  if (selected !== null && selected !== lastShown) setLastShown(selected);
  const shown = answeredElsewhere ?? selected;

  const open = (item: InboxItem) => {
    setAnsweredElsewhere(null);
    setSelectedId(item.id);
    if (item.readAt === null && environmentId !== null) {
      void markRead({ environmentId, input: { ids: [item.id], read: true } });
    }
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("inbox", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`Inbox breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <T>Inbox</T>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        {shown === null ? (
          loaded ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>
                  <T>You're all caught up</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>Nothing is waiting for your decision.</T>
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : null
        ) : (
          <div className="flex min-h-0 flex-1">
            <div className="w-80 shrink-0 overflow-y-auto border-r md:w-96">
              <InboxList
                groups={groups}
                environmentId={environmentId}
                selectedId={answeredElsewhere === null ? (selected?.id ?? null) : null}
                botFor={botFor}
                projectTitleFor={projectTitleFor}
                onOpen={open}
              />
            </div>
            <InboxDetail
              key={shown.id}
              item={shown}
              environmentId={environmentId}
              bot={botFor(shown)}
              projectTitle={projectTitleFor(shown)}
              answered={answeredElsewhere !== null}
              onSent={() => {
                setSentId(shown.id);
                setAnsweredElsewhere(null);
              }}
              onOpenThread={() =>
                environmentId === null
                  ? undefined
                  : void navigate({
                      to: "/$environmentId/$threadId",
                      params: { environmentId, threadId: shown.threadId },
                    })
              }
            />
          </div>
        )}
      </div>
    </SidebarInset>
  );
}
