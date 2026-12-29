import {
  type EnvironmentInboxItem,
  type InboxBotName,
  inboxRowText,
} from "@yunoo/client-runtime/state/inbox";
import { scopeProjectRef } from "@yunoo/client-runtime/environment";
import type { Bot, EnvironmentId, ProjectId } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react";

import { cn } from "~/lib/utils";
import { useProject } from "~/state/entities";
import { ProjectFavicon } from "../ProjectFavicon";
import { EnvironmentContextChip } from "../EnvironmentContextChip";
import { InboxAge, InboxItemAvatar } from "./InboxItemParts";
import { AppTroubleRow } from "./AppTroubleInbox";
import { AutomationInboxRow } from "./AutomationInbox";
import { environmentKey, type InboxPageEntry, isPageEntry, type PageRef } from "./inbox.logic";
import { useInboxAskText, useInboxDecisionText } from "./inboxAsk";
import { inboxBouilleState } from "./inboxKind";
import { WorkflowInboxRow } from "./WorkflowInboxQuestion";

/** The icon of the project the item's thread works on, before its name; none for no project. */
function InboxThreadProjectIcon(props: { environmentId: EnvironmentId; projectId: ProjectId }) {
  const project = useProject(scopeProjectRef(props.environmentId, props.projectId));
  if (project === null || project.isScratch) return null;
  return (
    <span aria-hidden className="flex shrink-0 self-center">
      <ProjectFavicon project={project} className="size-3.5 shrink-0" />
    </span>
  );
}

function InboxRow(props: {
  entry: EnvironmentInboxItem;
  bot: Bot | undefined;
  botName: InboxBotName;
  done: boolean;
  showEnvironment: boolean;
  selected: boolean;
  onOpen: () => void;
}) {
  const { environmentId, item } = props.entry;
  const ask = useInboxAskText(item, props.botName);
  const decision = useInboxDecisionText(item, props.botName);
  const unread = !props.done && item.readAt === null;
  const text = inboxRowText(item, props.done ? (decision ?? ask.question) : ask.question);
  const ticket = item.ticket;
  return (
    <li>
      <button
        type="button"
        data-testid={`inbox-item-${item.id}`}
        aria-current={props.selected ? "true" : undefined}
        onClick={props.onOpen}
        className={cn(
          "flex w-full cursor-pointer items-start gap-2 rounded-lg px-2 py-2.5 text-left text-sm hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
          props.selected && "bg-accent",
        )}
      >
        <span aria-hidden className="flex h-6 w-2 shrink-0 items-center justify-center">
          {unread ? <span className="size-2 rounded-full bg-info" /> : null}
        </span>
        <InboxItemAvatar
          environmentId={environmentId}
          bot={props.bot}
          state={inboxBouilleState(item)}
          size={24}
          className="size-6"
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
            <span className="flex min-w-0 items-baseline gap-1.5">
              {/* Before the thread's name only: an issue or a pull request names itself. */}
              {ticket === undefined || ticket.source === "thread" ? (
                <InboxThreadProjectIcon environmentId={environmentId} projectId={item.projectId} />
              ) : null}
              <span className="min-w-0 truncate">
                {ticket === undefined || ticket.label === null
                  ? (ticket?.title ?? item.title)
                  : `${ticket.label} · ${ticket.title}`}
              </span>
            </span>
            <span className="shrink-0">
              <InboxAge createdAt={item.createdAt} />
            </span>
          </span>
          <span className={cn("line-clamp-2", unread && "font-semibold")}>{text.title}</span>
          {text.excerpt === "" ? null : (
            <span className="line-clamp-2 text-xs text-muted-foreground">{text.excerpt}</span>
          )}
          {props.showEnvironment ? (
            <span className="flex items-center gap-2 text-xs">
              <EnvironmentContextChip record={{ environmentId, label: environmentId }} />
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

export function InboxList(props: {
  entries: ReadonlyArray<InboxPageEntry>;
  selected: PageRef | null;
  /** True in "Done": decision sentences, no unread dot. */
  done: boolean;
  /** True when the items come from more than one environment, so each says where it lives. */
  showEnvironment: boolean;
  botFor: (entry: EnvironmentInboxItem) => Bot | undefined;
  botName: (environmentId: EnvironmentId, botId: Bot["id"] | null) => string | null;
  /** Topics moving on without the owner: a line under the list, "For you" only. */
  othersCount: number;
  onOpen: (entry: InboxPageEntry) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-2 p-2">
      <ul className="flex flex-col gap-px">
        {props.entries.map((entry) =>
          entry.source === "automation" ? (
            <AutomationInboxRow
              key={environmentKey(entry.environmentId, entry.item.id)}
              entry={entry}
              done={props.done}
              showEnvironment={props.showEnvironment}
              selected={isPageEntry(entry, props.selected)}
              onOpen={() => props.onOpen(entry)}
            />
          ) : entry.source === "workflow" ? (
            <WorkflowInboxRow
              key={environmentKey(entry.environmentId, entry.item.id)}
              entry={entry}
              showEnvironment={props.showEnvironment}
              selected={isPageEntry(entry, props.selected)}
              onOpen={() => props.onOpen(entry)}
            />
          ) : entry.source === "app" ? (
            <AppTroubleRow
              key={environmentKey(entry.environmentId, entry.item.id)}
              entry={entry}
              showEnvironment={props.showEnvironment}
              selected={isPageEntry(entry, props.selected)}
              onOpen={() => props.onOpen(entry)}
            />
          ) : (
            <InboxRow
              key={environmentKey(entry.environmentId, entry.item.id)}
              entry={entry}
              bot={props.botFor(entry)}
              botName={(botId) => props.botName(entry.environmentId, botId)}
              done={props.done}
              showEnvironment={props.showEnvironment}
              selected={isPageEntry(entry, props.selected)}
              onOpen={() => props.onOpen(entry)}
            />
          ),
        )}
      </ul>
      {props.done || props.othersCount === 0 ? null : (
        <p className="px-2 pt-2 text-xs text-muted-foreground">
          {gt`${plural(
            { count: props.othersCount },
            {
              one: part`${{ count: props.othersCount }} other topic is moving without you`,
              other: part`${{ count: props.othersCount }} other topics are moving without you`,
            },
          )}`}
        </p>
      )}
    </div>
  );
}
