import type { EnvironmentId, InboxIssuePlanItem } from "@yunoo/contracts";
import { ChevronDownIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import ChatMarkdown from "../../ChatMarkdown";
import { useIssuePlanDecision } from "../../inbox/InboxIssuePlanDetail";
import { Button } from "../../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../ui/collapsible";
import { Textarea } from "../../ui/textarea";
import { TicketSection } from "./TicketLayout";

/** The plan the issue's bot wrote, and the person's answer to it. */
export function TicketPlan({
  plan,
  environmentId,
  title,
  botName,
}: {
  readonly plan: InboxIssuePlanItem;
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly botName: string | undefined;
}) {
  const gt = useGT();
  const decision = useIssuePlanDecision(plan, environmentId, () => undefined);
  const [open, setOpen] = useState(true);
  // A correction that was not sent comes back in its field.
  const [text, setText] = useState(decision.restored ?? "");
  const [correcting, setCorrecting] = useState(text !== "");
  const failed = plan.failed === true;
  const placeholder = gt`Changes to ask for`;
  const cancel = () => {
    setCorrecting(false);
    setText("");
  };
  const send = async () => {
    const changes = text.trim();
    if (changes === "" || decision.disabled) return;
    if (await decision.requestChanges(changes)) cancel();
  };
  return (
    <TicketSection title={gt`Plan to approve`}>
      <Collapsible
        open={open}
        onOpenChange={setOpen}
        render={<div className="overflow-hidden rounded-nd-item border border-nd-line" />}
      >
        <div className="flex min-h-11 items-center gap-2.5 px-3.5 py-2">
          <span className="shrink-0 rounded-nd-control border border-nd-line px-1.5 py-0.5 text-xs text-nd-text-muted">
            <T>Plan</T>
          </span>
          <h4 className="min-w-0 flex-1 truncate font-medium">{title}</h4>
          {botName === undefined ? null : (
            <span className="max-w-40 shrink-0 truncate text-xs text-nd-text-muted">
              {gt`Written by ${{ name: botName }}`}
            </span>
          )}
        </div>
        <CollapsiblePanel>
          <div className="border-t border-nd-line px-3.5 py-3">
            <ChatMarkdown text={plan.plan} cwd={undefined} parseRawHtml={false} />
          </div>
        </CollapsiblePanel>
        <CollapsibleTrigger className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 border-t border-nd-line text-xs text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          {open ? <T>Fold the plan</T> : <T>Show the plan</T>}
          <ChevronDownIcon aria-hidden className={cn("size-3.5", open && "rotate-180")} />
        </CollapsibleTrigger>
      </Collapsible>
      {correcting ? (
        <Textarea
          autoFocus
          aria-label={placeholder}
          placeholder={placeholder}
          value={text}
          disabled={decision.disabled}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              if (!decision.disabled) cancel();
            } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void send();
            }
          }}
        />
      ) : null}
      {decision.error === null ? null : (
        <p role="alert" className="text-destructive">
          {decision.error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {failed || correcting || botName === undefined ? null : (
          <p className="min-w-0 flex-1 text-nd-text-muted">
            {gt`${{ name: botName }} starts as soon as you agree.`}
          </p>
        )}
        {correcting ? (
          <>
            <Button size="sm" variant="outline" disabled={decision.disabled} onClick={cancel}>
              <T>Cancel</T>
            </Button>
            <Button
              size="sm"
              disabled={decision.disabled || text.trim() === ""}
              onClick={() => void send()}
            >
              <T>Send</T>
            </Button>
          </>
        ) : (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={decision.disabled}
              onClick={() => setCorrecting(true)}
            >
              <T context="verb, button that asks for changes to a plan">Correct</T>
            </Button>
            <Button size="sm" disabled={decision.disabled} onClick={decision.accept}>
              {failed ? <T>Plan again</T> : <T>Approve plan</T>}
            </Button>
          </>
        )}
      </div>
    </TicketSection>
  );
}
