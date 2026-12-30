import { useGT } from "gt-react";
import { CheckIcon, FileMinusIcon, FilePlusIcon, FileTextIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { DiffFileTreeEntry } from "../../diffs/DiffFileTree";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { TooltipPath } from "../../ui/tooltip";
import { reviewFolders } from "./reviewFiles.logic";

/** The files of a review, by folder, with a check on the ones already read. */
export function ReviewFiles({
  label,
  entries,
  selectedPath,
  isViewed,
  onSelect,
  tools,
  footer,
}: {
  readonly label: string;
  readonly entries: ReadonlyArray<DiffFileTreeEntry>;
  readonly selectedPath: string | null;
  readonly isViewed: (path: string) => boolean;
  readonly onSelect: (path: string) => void;
  readonly tools: ReactNode;
  readonly footer: ReactNode;
}) {
  const gt = useGT();
  return (
    <div className="hidden w-46 shrink-0 flex-col border-e border-nd-line @2xl/review:flex @5xl/review:w-56">
      {tools}
      <nav aria-label={label} className="min-h-0 flex-1 overflow-y-auto p-2 pt-1">
        {reviewFolders(entries).map((folder) => (
          <section key={folder.path} aria-label={folder.path || "/"}>
            <SharedTooltipTrigger
              render={<h3 className="truncate px-2 pt-2 pb-1 text-xs text-nd-text-muted" />}
              label={<TooltipPath>{folder.path || "/"}</TooltipPath>}
            >
              {folder.path || "/"}
            </SharedTooltipTrigger>
            {folder.files.map((file) => {
              const Icon =
                file.status === "added"
                  ? FilePlusIcon
                  : file.status === "deleted"
                    ? FileMinusIcon
                    : FileTextIcon;
              return (
                <button
                  key={file.path}
                  type="button"
                  aria-current={file.path === selectedPath ? "true" : undefined}
                  onClick={() => onSelect(file.path)}
                  className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-nd-control border border-transparent px-2 text-start text-nd-body text-nd-text outline-none [content-visibility:auto] [contain-intrinsic-block-size:28px] hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-current:border-nd-line-selected aria-current:bg-nd-selected-in-panel"
                >
                  <Icon
                    aria-label={
                      file.status === "added"
                        ? gt({ context: "file status" })`Added`
                        : file.status === "deleted"
                          ? gt({ context: "file status" })`Deleted`
                          : undefined
                    }
                    aria-hidden={
                      file.status === "added" || file.status === "deleted" ? undefined : true
                    }
                    className="size-3.5 shrink-0 text-nd-text-muted"
                  />
                  <span className="min-w-0 flex-1 truncate">{file.name}</span>
                  {isViewed(file.path) ? (
                    <CheckIcon
                      aria-label={gt({ context: "file marked as viewed" })`Viewed`}
                      className="size-3.5 shrink-0 text-nd-text-muted"
                    />
                  ) : null}
                </button>
              );
            })}
          </section>
        ))}
      </nav>
      {footer}
    </div>
  );
}
