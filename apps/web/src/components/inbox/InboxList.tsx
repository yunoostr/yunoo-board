import type { Bot } from "@yunoo/contracts";

import { cn } from "~/lib/utils";
import { EnvironmentContextChip } from "../EnvironmentContextChip";
import { InboxAge, InboxItemAvatar } from "./InboxItemParts";
import {
  type EnvironmentInboxItem,
  type InboxGroup,
  type InboxItemRef,
  environmentKey,
  isInboxItemRef,
} from "./inbox.logic";
import {
  INBOX_KIND_CLASS,
  inboxBouilleState,
  useInboxKindLabel,
  useInboxOutcomeLabel,
} from "./inboxKind";

function InboxRow(props: {
  entry: EnvironmentInboxItem;
  bot: Bot | undefined;
  projectTitle: string | null;
  showEnvironment: boolean;
  selected: boolean;
  onOpen: () => void;
}) {
  const { environmentId, item } = props.entry;
  const kindLabel = useInboxKindLabel();
  const outcomeLabel = useInboxOutcomeLabel();
  return (
    <li>
      <button
        type="button"
        data-testid={`inbox-item-${item.id}`}
        aria-current={props.selected ? "true" : undefined}
        onClick={props.onOpen}
        className={cn(
          "flex w-full cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
          props.selected && "bg-accent",
        )}
      >
        <InboxItemAvatar
          environmentId={environmentId}
          bot={props.bot}
          state={inboxBouilleState(item)}
          size={24}
          className="size-6"
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span
              className={cn(
                "min-w-0 truncate",
                item.readAt === null && item.doneAt === null
                  ? "font-semibold"
                  : "font-normal text-muted-foreground",
              )}
            >
              {item.title}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              <InboxAge createdAt={item.createdAt} />
            </span>
          </span>
          {item.summary === "" ? null : (
            <span className="block truncate text-muted-foreground">{item.summary}</span>
          )}
          <span className="flex items-center gap-2 text-xs">
            <span className={cn("font-medium", INBOX_KIND_CLASS[item.kind])}>
              {item.outcome === undefined ? kindLabel(item.kind) : outcomeLabel(item.outcome)}
            </span>
            {props.projectTitle === null ? null : (
              <span className="min-w-0 truncate text-muted-foreground">{props.projectTitle}</span>
            )}
            {props.showEnvironment ? (
              <EnvironmentContextChip record={{ environmentId, label: environmentId }} />
            ) : null}
          </span>
        </span>
      </button>
    </li>
  );
}

export function InboxList(props: {
  groups: ReadonlyArray<InboxGroup>;
  selected: InboxItemRef | null;
  /** True when the items come from more than one environment, so each says where it lives. */
  showEnvironment: boolean;
  botFor: (entry: EnvironmentInboxItem) => Bot | undefined;
  projectTitleFor: (entry: EnvironmentInboxItem) => string | null;
  onOpen: (entry: EnvironmentInboxItem) => void;
  /** False for a single group listed as it comes, like Updates and Done. */
  headings?: boolean;
}) {
  const headings = props.headings ?? true;
  return (
    <div className="flex flex-col gap-4 p-2">
      {props.groups.map((group) => (
        <section key={group.key} aria-label={headings ? group.label : undefined}>
          {headings ? (
            <h2 className="px-3 pb-1 text-xs font-medium text-muted-foreground">{group.label}</h2>
          ) : null}
          <ul className="flex flex-col gap-px">
            {group.items.map((entry) => (
              <InboxRow
                key={environmentKey(entry.environmentId, entry.item.id)}
                entry={entry}
                bot={props.botFor(entry)}
                projectTitle={props.projectTitleFor(entry)}
                showEnvironment={props.showEnvironment}
                selected={isInboxItemRef(entry, props.selected)}
                onOpen={() => props.onOpen(entry)}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
