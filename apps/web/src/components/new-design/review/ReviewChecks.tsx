import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { Button } from "../../ui/button";
import { TicketCard, TICKET_CARD_ROW_CLASS, TicketSection } from "../ticket/TicketLayout";

/** The checks: one line that says where they are, over the ones that failed or, on demand, all. */
export function ReviewChecks({
  icon,
  label,
  summary,
  count,
  open,
  onOpenChange,
  children,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly summary: ReactNode;
  readonly count: number;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** A row for each check to show. */
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <TicketSection
      data-pull-request-summary-section="checks"
      title={gt({ context: "CI checks section" })`Checks`}
      actions={
        count === 0 ? null : (
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={open}
            onClick={() => onOpenChange(!open)}
          >
            {open ? gt`Show less` : gt`See all ${{ count }}`}
          </Button>
        )
      }
    >
      <TicketCard>
        <li className={TICKET_CARD_ROW_CLASS}>
          {icon}
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <span className="shrink-0 text-xs text-nd-text-muted">{summary}</span>
        </li>
        {children}
      </TicketCard>
    </TicketSection>
  );
}
