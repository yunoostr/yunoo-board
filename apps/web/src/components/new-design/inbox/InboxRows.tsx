import { type EnvironmentInboxItem, inboxRowText } from "@yunoo/client-runtime/state/inbox";
import type { EnvironmentAppTrouble } from "@yunoo/client-runtime/state/appTroubles";
import type { EnvironmentAutomationItem } from "@yunoo/client-runtime/state/automationInbox";
import type { EnvironmentWorkflowQuestion } from "@yunoo/client-runtime/state/codeWorkflows";
import { readWorkflowQuestion } from "@yunoo/client-runtime/workflows";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { CodeIcon, UnplugIcon, WorkflowIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { useEnvironment } from "~/state/environments";
import { useTroubleText } from "../../inbox/AppTroubleInbox";
import { useItemTitle, useOutcomeText, useRequestBot } from "../../inbox/AutomationInbox";
import { environmentKey, type InboxPageEntry } from "../../inbox/inbox.logic";
import { useInboxAskText, useInboxDecisionText } from "../../inbox/inboxAsk";
import { InboxAge, InboxItemAvatar } from "../../inbox/InboxItemParts";
import { ListRow } from "../ListRow";
import { useApprovalWords } from "../requests/approvalWords";
import { RequestIcon } from "./RequestIcon";

interface RowProps {
  readonly done: boolean;
  readonly showEnvironment: boolean;
  readonly selected: boolean;
  readonly onOpen: () => void;
}

/** A request in the list: who asks, what, and since when. */
function Row({
  id,
  environmentId,
  icon,
  name,
  text,
  createdAt,
  unread,
  ...props
}: RowProps & {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly icon: ReactNode;
  readonly name: ReactNode;
  readonly text: string;
  readonly createdAt: string;
  readonly unread: boolean;
}) {
  const machine = useEnvironment(props.showEnvironment ? environmentId : null)?.label;
  return (
    <ListRow
      data-testid={id}
      // A row sizes the icon it holds itself, and would shrink a face.
      icon={<span className="flex shrink-0">{icon}</span>}
      label={
        machine === undefined ? (
          name
        ) : (
          <>
            {name} <span className="font-normal text-nd-text-faint">{machine}</span>
          </>
        )
      }
      description={<span className={cn(unread && "text-nd-text")}>{text}</span>}
      end={<InboxAge createdAt={createdAt} />}
      selected={props.selected}
      onClick={props.onOpen}
      className="mb-0.5"
    />
  );
}

function ThreadRow({
  entry,
  bot,
  botName,
  ...props
}: RowProps & {
  readonly entry: EnvironmentInboxItem;
  readonly bot: Bot | undefined;
  readonly botName: (id: Bot["id"] | null) => string | null;
}) {
  const gt = useGT();
  const { environmentId, item } = entry;
  const ask = useInboxAskText(item, botName);
  const decision = useInboxDecisionText(item, botName);
  const words = useApprovalWords(
    item.kind === "approval" ? item.requestKind : "command",
    bot?.name ?? null,
  );
  const question =
    item.kind === "approval" && item.appCall === undefined ? words.title : ask.question;
  return (
    <Row
      {...props}
      id={`inbox-item-${item.id}`}
      environmentId={environmentId}
      icon={
        <InboxItemAvatar
          environmentId={environmentId}
          bot={bot}
          state="idle"
          size={32}
          className="size-8"
        />
      }
      name={bot?.name ?? (item.ticket?.title || item.title || gt`Untitled thread`)}
      text={inboxRowText(item, props.done ? (decision ?? question) : question).title}
      createdAt={props.done ? (item.doneAt ?? item.createdAt) : item.createdAt}
      unread={!props.done && item.readAt === null}
    />
  );
}

function AutomationRow({
  entry,
  ...props
}: RowProps & { readonly entry: EnvironmentAutomationItem }) {
  const { item } = entry;
  const title = useItemTitle(item);
  const outcome = useOutcomeText(item);
  const asker = useRequestBot(entry);
  return (
    <Row
      {...props}
      id={`inbox-automation-${item.id}`}
      environmentId={entry.environmentId}
      icon={
        asker === null ? (
          <RequestIcon icon={WorkflowIcon} size="row" />
        ) : (
          <InboxItemAvatar
            environmentId={asker.environmentId}
            bot={asker.bot}
            state="idle"
            size={32}
            className="size-8"
          />
        )
      }
      name={asker?.bot.name ?? item.automationName}
      text={props.done ? (outcome ?? title) : title}
      createdAt={item.createdAt}
      unread={!props.done && item.kind === "approval" && item.outcome === null}
    />
  );
}

function WorkflowRow({
  entry,
  ...props
}: RowProps & { readonly entry: EnvironmentWorkflowQuestion }) {
  const { item } = entry;
  return (
    <Row
      {...props}
      id={`inbox-workflow-${item.question.runId}`}
      environmentId={entry.environmentId}
      icon={<RequestIcon icon={CodeIcon} size="row" />}
      name={item.run.workflow}
      text={readWorkflowQuestion(item.question).title}
      createdAt={item.createdAt}
      unread
    />
  );
}

function AppRow({ entry, ...props }: RowProps & { readonly entry: EnvironmentAppTrouble }) {
  const text = useTroubleText(entry);
  return (
    <Row
      {...props}
      id={`inbox-${entry.item.id}`}
      environmentId={entry.environmentId}
      icon={<RequestIcon icon={UnplugIcon} size="row" />}
      name={text.about}
      text={text.title}
      createdAt={entry.item.createdAt}
      unread
    />
  );
}

export function InboxRows(props: {
  readonly entries: ReadonlyArray<InboxPageEntry>;
  readonly done: boolean;
  readonly showEnvironment: boolean;
  readonly isSelected: (entry: InboxPageEntry) => boolean;
  readonly botFor: (entry: EnvironmentInboxItem) => Bot | undefined;
  readonly botName: (environmentId: EnvironmentId, id: Bot["id"] | null) => string | null;
  readonly onOpen: (entry: InboxPageEntry) => void;
}) {
  return (
    <ul>
      {props.entries.map((entry) => {
        const row = {
          done: props.done,
          showEnvironment: props.showEnvironment,
          selected: props.isSelected(entry),
          onOpen: () => props.onOpen(entry),
        };
        return (
          <li key={environmentKey(entry.environmentId, entry.item.id)}>
            {entry.source === "automation" ? (
              <AutomationRow {...row} entry={entry} />
            ) : entry.source === "workflow" ? (
              <WorkflowRow {...row} entry={entry} />
            ) : entry.source === "app" ? (
              <AppRow {...row} entry={entry} />
            ) : (
              <ThreadRow
                {...row}
                entry={entry}
                bot={props.botFor(entry)}
                botName={(id) => props.botName(entry.environmentId, id)}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
