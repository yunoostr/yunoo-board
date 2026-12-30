import { ChevronLeftIcon, XIcon } from "lucide-react";
import { useGT } from "gt-react";

import { Button } from "../../ui/button";
import { FrameTools } from "../appFrameSlots";

/** Back to the list the open issue came from. */
export function BackToIssues({ onBack }: { readonly onBack: () => void }) {
  const gt = useGT();
  return (
    <button
      type="button"
      onClick={onBack}
      className="flex h-(--nd-control-height) shrink-0 cursor-pointer items-center gap-1 rounded-nd-control px-1.5 text-nd-control text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <ChevronLeftIcon aria-hidden className="size-3.5" />
      {gt({ context: "page title, list of issues" })`Issues`}
    </button>
  );
}

/** The open issue's name, on the tab that stands over its page. */
export function TicketTab({ children }: { readonly children: string }) {
  return (
    <span className="flex h-(--nd-control-height) min-w-0 items-center rounded-nd-control border border-nd-line-selected bg-nd-selected px-2.5 text-nd-control">
      <span className="truncate">{children}</span>
    </span>
  );
}

/** At the end of the top row, after the open issue's own tools. */
export function CloseTicket({ onClose }: { readonly onClose: () => void }) {
  const gt = useGT();
  return (
    <FrameTools>
      <div className="order-last flex h-full items-center">
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`Close the issue`}
          onClick={onClose}
        >
          <XIcon aria-hidden />
        </Button>
      </div>
    </FrameTools>
  );
}
