import type { ScopedThreadRef } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react";
import { FileDiffIcon, FileTextIcon } from "lucide-react";
import { useState } from "react";

import { selectThreadBranchBaseRef, useDiffPanelStore } from "~/diffPanelStore";
import { useBranchChanges } from "~/hooks/useBranchChanges";
import { useEnvironmentQuery } from "~/state/query";
import { vcsEnvironment } from "~/state/vcs";

import { ThreadDetailsControl, ThreadDetailsMoreButton } from "../chat/ThreadDetailsControl";
import { THREAD_DETAILS_PANEL_ICON_CLASS } from "../chat/threadDetailsPanelStyles";
import { resolveChangesTotals } from "../GitActionsControl.logic";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { DetailsSection } from "./DetailsTab";

const SHOWN_FILES = 8;

/** The files this thread's branch changes, against the base the Changes view compares with. */
export function DetailsChangedFiles({
  threadRef,
  gitCwd,
  workspaceMutationId,
  onOpenChanges,
  onOpenFile,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly gitCwd: string | null;
  readonly workspaceMutationId: string | null;
  readonly onOpenChanges: (() => void) | undefined;
  readonly onOpenFile: ((filePath: string) => void) | undefined;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const { environmentId } = threadRef;
  // The same subscription the Git actions hold, so this adds no read of its own.
  const { data: status } = useEnvironmentQuery(
    gitCwd === null ? null : vcsEnvironment.status({ environmentId, input: { cwd: gitCwd } }),
  );
  const branchChanges = useBranchChanges({
    environmentId,
    cwd: status?.isRepo === false ? null : gitCwd,
    baseRef: useDiffPanelStore((state) => selectThreadBranchBaseRef(state, threadRef)),
    status,
    workspaceMutationId,
  });
  const totals = resolveChangesTotals(status, branchChanges);
  if (totals === null) return null;
  const comparison = totals.baseRef === null ? gt`Uncommitted` : gt`vs ${{ ref: totals.baseRef }}`;
  const end = (
    <SharedTooltipTrigger render={<span className="min-w-0 truncate" />} label={comparison}>
      {comparison}
    </SharedTooltipTrigger>
  );
  const files = branchChanges?.files;
  if (files === undefined) {
    // No list of files, as from an older server: the line counts still open the changes.
    if (totals.insertions === 0 && totals.deletions === 0) return null;
    return (
      <DetailsSection id="files" title={gt`Changed files`} end={end}>
        <div data-details-rows>
          <ThreadDetailsControl disabled={!onOpenChanges} onClick={onOpenChanges}>
            <FileDiffIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{gt`Changes`}</span>
            <LineCounts additions={totals.insertions} deletions={totals.deletions} />
          </ThreadDetailsControl>
        </div>
      </DetailsSection>
    );
  }
  if (files.length === 0) return null;
  const remaining = files.length - SHOWN_FILES;
  return (
    <DetailsSection
      id="files"
      title={gt`${plural(
        { count: files.length },
        {
          one: part`${{ count: files.length }} changed file`,
          other: part`${{ count: files.length }} changed files`,
        },
      )}`}
      end={end}
    >
      <ul data-details-rows>
        {(expanded ? files : files.slice(0, SHOWN_FILES)).map((file) => (
          <li key={file.path}>
            <ThreadDetailsControl
              title={file.path}
              disabled={!onOpenFile}
              onClick={() => onOpenFile?.(file.path)}
            >
              <FileTextIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{file.path.split("/").at(-1)}</span>
              <LineCounts additions={file.additions} deletions={file.deletions} />
            </ThreadDetailsControl>
          </li>
        ))}
      </ul>
      {remaining > 0 ? (
        <ThreadDetailsMoreButton
          expanded={expanded}
          remaining={remaining}
          onToggle={() => setExpanded((value) => !value)}
        />
      ) : null}
    </DetailsSection>
  );
}

function LineCounts({
  additions,
  deletions,
}: {
  readonly additions: number;
  readonly deletions: number;
}) {
  const gt = useGT();
  return (
    <span
      role="group"
      aria-label={gt`${{ additions }} additions, ${{ deletions }} deletions`}
      className="flex shrink-0 gap-2 ps-2 font-mono font-normal text-xs tabular-nums"
    >
      <span aria-hidden className="text-nd-added">
        {additions > 0 ? `+${additions}` : null}
      </span>
      <span aria-hidden className="min-w-6 text-end text-nd-removed">
        {deletions > 0 ? `-${deletions}` : null}
      </span>
    </span>
  );
}
