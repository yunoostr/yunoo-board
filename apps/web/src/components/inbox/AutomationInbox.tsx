import type { EnvironmentAutomationItem } from "@yunoo/client-runtime/state/automationInbox";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type AutomationInboxItem } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, WorkflowIcon } from "lucide-react";
import { useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { formatDateTimeTimestamp } from "~/timestampFormat";
import { automationInbox } from "~/state/inbox";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { EnvironmentContextChip } from "../EnvironmentContextChip";
import { Button } from "../ui/button";
import { InboxAge } from "./InboxItemParts";

function AutomationIcon(props: { readonly className: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground",
        props.className,
      )}
    >
      <WorkflowIcon className="size-1/2" />
    </span>
  );
}

/** The sentence a request ended on, or null while it still waits. */
function useOutcomeText(item: AutomationInboxItem) {
  const gt = useGT();
  if (item.kind !== "approval") {
    return item.doneAt === null ? null : gt`You put this message away.`;
  }
  switch (item.outcome) {
    case null:
      return null;
    // The choice in its own words, such as "Close VEL-48", when it had some.
    case "approved":
      return item.approveLabel === ""
        ? gt`You approved. The automation went on.`
        : gt`You chose “${{ choice: item.approveLabel }}”. The automation went on.`;
    case "refused":
      return item.refuseLabel === ""
        ? gt`You refused. The automation took the other path.`
        : gt`You chose “${{ choice: item.refuseLabel }}”. The automation took the other path.`;
    case "expired":
      return gt`No answer came in time. The automation went on without it.`;
    case "cancelled":
      return gt`The run ended before anyone answered.`;
  }
}

/** The line that names a request. */
function useItemTitle(item: AutomationInboxItem) {
  const gt = useGT();
  switch (item.kind) {
    case "approval":
      return item.question;
    case "message":
      return item.text;
    case "failure":
      return gt`It cannot read ${{ project: item.project }}, so it starts nothing.`;
  }
}

export function AutomationInboxRow(props: {
  readonly entry: EnvironmentAutomationItem;
  readonly done: boolean;
  readonly showEnvironment: boolean;
  readonly selected: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { environmentId, item } = props.entry;
  const outcome = useOutcomeText(item);
  const waiting = item.kind === "approval" && item.outcome === null;
  const title = useItemTitle(item);
  const excerpt = props.done
    ? (outcome ?? "")
    : waiting
      ? gt`The automation waits for your approval to go on.`
      : "";
  return (
    <li>
      <button
        type="button"
        data-testid={`inbox-automation-${item.id}`}
        aria-current={props.selected ? "true" : undefined}
        onClick={props.onOpen}
        className={cn(
          "flex w-full cursor-pointer items-start gap-2 rounded-lg px-2 py-2.5 text-left text-sm hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
          props.selected && "bg-accent",
        )}
      >
        <span aria-hidden className="flex h-6 w-2 shrink-0 items-center justify-center">
          {!props.done && waiting ? <span className="size-2 rounded-full bg-info" /> : null}
        </span>
        <AutomationIcon className="size-6" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
            <span className="min-w-0 truncate">{item.automationName}</span>
            <span className="shrink-0">
              <InboxAge createdAt={item.createdAt} />
            </span>
          </span>
          <span className={cn("line-clamp-2", !props.done && waiting && "font-semibold")}>
            {title}
          </span>
          {excerpt === "" ? null : (
            <span className="line-clamp-2 text-xs text-muted-foreground">{excerpt}</span>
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

export function AutomationInboxDetail(props: {
  readonly entry: EnvironmentAutomationItem;
  readonly showEnvironment: boolean;
  /** It left the list while on screen: shown as it ended, with no choice left to make. */
  readonly closed: boolean;
  /** The owner answered or put it away: the next request opens. */
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const { environmentId, item } = props.entry;
  const outcome = useOutcomeText(item);
  const title = useItemTitle(item);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const canRespond = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const answer = useAtomCommand(automationInbox.answer, { reportFailure: false });
  const putAway = useAtomCommand(automationInbox.done, { reportFailure: false });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (run: () => ReturnType<typeof answer>) => {
    if (!canRespond || sending) return;
    setSending(true);
    setError(null);
    const result = await run();
    setSending(false);
    if (result._tag === "Success") return props.onSent();
    const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    if (failure !== null) {
      setError(failure instanceof Error ? failure.message : gt`The answer was not sent`);
    }
  };
  const decide = (approve: boolean) =>
    send(() => answer({ environmentId, input: { id: item.id, approve } }));

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-6 scrollbar-gutter-both">
      <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-5">
        <header className="flex flex-col gap-3">
          <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
            <AutomationIcon className="size-5" />
            <span className="truncate">{item.automationName}</span>
            {props.showEnvironment ? (
              <EnvironmentContextChip record={{ environmentId, label: environmentId }} />
            ) : null}
          </p>
          <h2 className="text-lg font-semibold">{title}</h2>
          {item.kind === "failure" ? (
            <>
              <p className="text-sm text-muted-foreground">{item.detail}</p>
              <p className="text-sm text-muted-foreground">
                {gt`It tries again, less and less often, until it can read it. If its account was disconnected, connect it again in Settings.`}
              </p>
            </>
          ) : null}
          {item.kind === "approval"
            ? (item.merges ?? []).map((merge) => (
                <p key={merge.url} className="text-sm text-muted-foreground">
                  {gt`Merges ${{ name: merge.name }} at commit ${{ commit: merge.headSha.slice(0, 7) }}, and no later one.`}
                </p>
              ))
            : null}
          {item.kind === "approval" && item.outcome === null && item.deadline !== null ? (
            <p className="text-sm text-muted-foreground">
              {gt`Without an answer by ${{ deadline: formatDateTimeTimestamp(item.deadline, timestampFormat) }}, the automation decides by itself.`}
            </p>
          ) : null}
          {outcome === null ? (
            props.closed ? (
              <p className="text-sm text-muted-foreground">
                {gt`This request no longer waits for you.`}
              </p>
            ) : null
          ) : (
            <p className="text-sm text-muted-foreground">{outcome}</p>
          )}
        </header>
        {item.kind === "approval" && item.outcome === null && !props.closed ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!canRespond || sending} onClick={() => void decide(true)}>
              {item.approveLabel === "" ? gt`Approve` : item.approveLabel}
            </Button>
            <Button
              variant="outline"
              disabled={!canRespond || sending}
              onClick={() => void decide(false)}
            >
              {item.refuseLabel === "" ? gt`Refuse` : item.refuseLabel}
            </Button>
            <Link
              to="/automations"
              search={{ q: item.automationName }}
              className="ms-2 inline-flex items-center gap-1 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {gt`See the automation`}
              <ArrowRightIcon aria-hidden className="size-3.5" />
            </Link>
          </div>
        ) : null}
        {item.kind !== "approval" && item.doneAt === null && !props.closed ? (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              disabled={!canRespond || sending}
              onClick={() => void send(() => putAway({ environmentId, input: { ids: [item.id] } }))}
            >
              {gt`Put away`}
            </Button>
          </div>
        ) : null}
        {error === null ? null : (
          <p role="alert" className="text-sm text-destructive-foreground">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
