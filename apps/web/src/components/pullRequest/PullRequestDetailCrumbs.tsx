import type { ScopedThreadRef } from "@yunoo/contracts";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { useGT, select } from "gt-react";
import { ExternalLinkIcon } from "~/icons";

import { useOpenLink } from "~/browser/useOpenLink";
import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

import { changeRequestTermKind } from "./changeRequestTerm";

interface CrumbsPullRequest {
  readonly url: string;
  readonly provider: string;
  readonly number: number;
  readonly repository: string;
  readonly title: string;
}

function NumberLink({
  detail,
  threadRef,
  toneClassName,
  openOnHostText,
}: {
  detail: CrumbsPullRequest;
  threadRef: ScopedThreadRef | null;
  toneClassName: string;
  openOnHostText: string;
}) {
  const gt = useGT();
  const openLink = useOpenLink(threadRef);
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          onClick={(event) => void openLink(detail.url, { event }).catch(console.error)}
          onAuxClick={(event) => {
            if (event.button === 1) void openLink(detail.url, { event }).catch(console.error);
          }}
          data-link-href={detail.url}
          className={cn(
            "inline-flex shrink-0 cursor-pointer items-center gap-0.5 font-medium underline-offset-2 hover:underline",
            toneClassName,
          )}
          aria-label={gt`Open ${select(
            {
              term: changeRequestTermKind(sourceControlClients.get(detail.provider).changeRequest),
            },
            {
              mr: "merge request",
              cr: "change request",
              other: "pull request",
            },
          )} #${{ number: detail.number }} on host`}
        >
          #{detail.number}
          <ExternalLinkIcon aria-hidden className="size-2.5" />
        </button>
      }
      label={openOnHostText}
    />
  );
}

/** The repository and the number, above the title. */
export function PullRequestDetailCrumbs({
  detail,
  threadRef,
  toneClassName,
  repositoryUrl,
  openOnHostText,
}: {
  detail: CrumbsPullRequest | null;
  threadRef: ScopedThreadRef | null;
  toneClassName: string | null;
  repositoryUrl: string | null;
  openOnHostText: string;
}) {
  const gt = useGT();
  const openLink = useOpenLink(threadRef);
  const ready = detail !== null && toneClassName !== null;
  return (
    <div className="flex h-7 min-w-0 items-center gap-1 overflow-hidden text-sm text-muted-foreground sm:text-xs">
      {ready ? (
        <>
          <SharedTooltipTrigger
            render={
              repositoryUrl ? (
                <button
                  type="button"
                  data-link-href={repositoryUrl}
                  onClick={(event) => void openLink(repositoryUrl, { event }).catch(console.error)}
                  onAuxClick={(event) => {
                    if (event.button === 1)
                      void openLink(repositoryUrl, { event }).catch(console.error);
                  }}
                  className="min-w-0 cursor-pointer truncate text-left font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                >
                  {detail.repository}
                </button>
              ) : (
                <span className="min-w-0 truncate font-medium text-muted-foreground">
                  {detail.repository}
                </span>
              )
            }
            label={
              repositoryUrl
                ? gt`Open ${{ repository: detail.repository }} repository`
                : detail.repository
            }
          />
          <NumberLink
            detail={detail}
            threadRef={threadRef}
            toneClassName={toneClassName}
            openOnHostText={openOnHostText}
          />
        </>
      ) : null}
    </div>
  );
}
