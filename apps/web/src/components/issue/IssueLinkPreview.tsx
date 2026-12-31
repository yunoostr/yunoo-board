import type { EnvironmentId, IssueDetail, IssueRef } from "@yunoo/contracts";
import { T, useGT, Var } from "gt-react";
import type { ComponentPropsWithoutRef, ReactElement } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { issueEnvironment } from "~/state/issues";
import { useEnvironmentQuery } from "~/state/query";

import { PullRequestActorAvatar } from "../pullRequest/pullRequestPresentation";
import { LinkCardAddress, LinkCardFrame, LinkCardPending } from "../LinkCard";
import { PreviewCard } from "../ui/preview-card";
import { issueStatePresentation } from "./issuePresentation";

export interface IssueLinkPreviewTarget {
  readonly environmentId: EnvironmentId;
  readonly input: IssueRef;
}

export function IssueLinkPreview({
  link,
  originalUrl,
  target,
  note,
}: {
  link: ReactElement<ComponentPropsWithoutRef<"a">>;
  originalUrl: string;
  target: IssueLinkPreviewTarget;
  /** Said when the link's own name may not be the issue's. */
  note?: string | null;
}) {
  return (
    <PreviewCard trigger={link}>
      <LinkCardFrame>
        <IssueCard target={target} />
        {note ? <p className="mt-2 text-xs text-muted-foreground">{note}</p> : null}
        <LinkCardAddress address={originalUrl} />
      </LinkCardFrame>
    </PreviewCard>
  );
}

/** Also a pull request card's fallback, when its reference turns out to be an issue. */
export function IssueCard({ target }: { target: IssueLinkPreviewTarget }) {
  const gt = useGT();
  const query = useEnvironmentQuery(issueEnvironment.detail(target));
  if (query.data !== null) return <IssuePreviewCardBody detail={query.data} />;
  const { scope, key } = target.input;
  return (
    <LinkCardPending
      name={scope}
      number={/^\d+$/.test(key) ? `#${key}` : key}
      failure={query.error === null ? null : gt`Yunoo could not read this issue.`}
    />
  );
}

function IssuePreviewCardBody({ detail }: { detail: IssueDetail }) {
  const state = issueStatePresentation(detail.state);
  const createdAt = <RelativeTime timestamp={detail.createdAt} />;
  const author = detail.author;
  const authorLabel =
    author === null
      ? "ghost"
      : author.name && author.name !== author.login
        ? `${author.name} (@${author.login})`
        : author.login;
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
        <span className="min-w-0 truncate">{detail.scope}</span>
        <span className="shrink-0">{detail.displayKey}</span>
        <span aria-hidden>·</span>
        <span className="inline-flex shrink-0 items-center gap-1">
          <state.Icon aria-hidden className={`size-3 ${state.toneClassName}`} />
          {state.label}
        </span>
      </div>
      <p className="mt-1 text-sm font-medium leading-snug text-foreground text-pretty">
        {detail.title}
      </p>
      <div className="mt-2 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <PullRequestActorAvatar actor={author} className="size-4" />
        <span className="min-w-0 truncate">{authorLabel}</span>
        <span aria-hidden>·</span>
        <span className="shrink-0">
          <T>
            opened <Var>{createdAt}</Var>
          </T>
        </span>
      </div>
    </div>
  );
}
