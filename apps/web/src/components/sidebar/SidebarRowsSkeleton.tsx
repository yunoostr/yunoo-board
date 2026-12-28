import { cn } from "~/lib/utils";
import { Skeleton } from "../ui/skeleton";

/** How long the sidebar shows grey rows before it says that nobody answers. */
export const SLOW_ANSWER_MS = 10_000;

/** Grey rows of the height of the rows to come, so nothing moves when those replace them. */
export function SidebarRowsSkeleton(props: {
  testId: string;
  /** The height of the real rows. */
  rowClassName: string;
  count: number;
  /** Bots: a round face and two lines, instead of one line. */
  faces?: boolean;
}) {
  return (
    <div aria-hidden data-testid={props.testId} className="flex flex-col gap-px">
      {Array.from({ length: props.count }, (_, index) => (
        <div key={index} className={cn("flex items-center gap-2.5 ps-3 pe-2", props.rowClassName)}>
          {props.faces ? <Skeleton shape="pill" className="size-9 shrink-0" /> : null}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className={cn("h-3", index % 2 === 0 ? "w-1/2" : "w-2/5")} />
            {props.faces ? <Skeleton className="h-2.5 w-3/4" /> : null}
          </div>
        </div>
      ))}
    </div>
  );
}
