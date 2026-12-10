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
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { InboxDetail } from "./InboxDetail";
import { InboxList } from "./InboxList";
import { flatInboxGroups, groupInboxItems, selectedInboxItem } from "./inbox.logic";

type InboxTab = "needs-you" | "updates" | "done";

function InboxTabEmpty({ tab }: { readonly tab: InboxTab }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>
          {tab === "needs-you" ? (
            <T>You're all caught up</T>
          ) : tab === "updates" ? (
            <T>No updates yet</T>
          ) : (
            <T>No decisions yet</T>
          )}
        </EmptyTitle>
        <EmptyDescription>
          {tab === "needs-you" ? (
            <T>Nothing is waiting for your decision.</T>
          ) : tab === "updates" ? (
            <T>Finished tasks and ready previews show up here.</T>
          ) : (
            <T>Decisions you take appear here with what you decided.</T>
          )}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function InboxPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, items, updates, done, loaded } = usePrimaryInbox();
  const { bots } = usePrimaryBots();
  const projects = useProjects();
  const markRead = useAtomCommand(inboxEnvironment.markRead);
  const [tab, setTab] = useState<InboxTab>("needs-you");
  const [selectedId, setSelectedId] = useState<InboxItem["id"] | null>(null);
  const unreadUpdates = updates.filter((update) => update.readAt === null);
  const groups =
    tab === "needs-you"
      ? groupInboxItems(items)
      : flatInboxGroups(tab === "updates" ? updates : done);
  const selected = selectedInboxItem(groups, selectedId);
  const botFor = (item: InboxItem) => bots.find((bot) => bot.id === item.botId);
  const projectTitleFor = (item: InboxItem) =>
    projects.find((project) => project.id === item.projectId)?.title ?? null;

  const [lastShown, setLastShown] = useState<InboxItem | null>(null);
  const [sentId, setSentId] = useState<InboxItem["id"] | null>(null);
  const [answeredElsewhere, setAnsweredElsewhere] = useState<InboxItem | null>(null);
  if (
    tab === "needs-you" &&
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
    if (item.readAt === null && item.doneAt === null && environmentId !== null) {
      void markRead({ environmentId, input: { ids: [item.id], read: true } });
    }
  };

  const markAllRead = () => {
    if (environmentId === null) return;
    void markRead({
      environmentId,
      input: { ids: unreadUpdates.map((update) => update.id), read: true },
    });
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
        <div className="flex items-center justify-between gap-3 border-b px-4 py-2">
          <ToggleGroup
            aria-label={gt`Inbox tabs`}
            value={[tab]}
            onValueChange={(next) => {
              const value = next[0];
              if (value !== "needs-you" && value !== "updates" && value !== "done") return;
              setTab(value);
              setSelectedId(null);
              setLastShown(null);
              setAnsweredElsewhere(null);
            }}
          >
            <Toggle value="needs-you">
              <T>Needs you</T>
              {items.length > 0 ? <span className="tabular-nums">{items.length}</span> : null}
            </Toggle>
            <Toggle value="updates">
              <T>Updates</T>
              {unreadUpdates.length > 0 ? (
                <span className="tabular-nums">{unreadUpdates.length}</span>
              ) : null}
            </Toggle>
            <Toggle value="done">
              <T>Done</T>
            </Toggle>
          </ToggleGroup>
          {tab === "updates" ? (
            <Button
              variant="outline"
              size="sm"
              disabled={unreadUpdates.length === 0}
              onClick={markAllRead}
            >
              <T>Mark all read</T>
            </Button>
          ) : null}
        </div>
        {shown === null ? (
          loaded ? (
            <InboxTabEmpty tab={tab} />
          ) : null
        ) : (
          <div className="flex min-h-0 flex-1">
            <div className="w-80 shrink-0 overflow-y-auto border-r md:w-96">
              <InboxList
                groups={groups}
                headings={tab === "needs-you"}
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
