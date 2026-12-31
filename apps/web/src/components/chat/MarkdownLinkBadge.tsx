import {
  isLinkTargetLabel,
  linkBadgeTarget,
  type LinkBadgeTarget,
} from "@yunoo/client-runtime/link-badges";
import type { EnvironmentId, IssueRef, PullRequestRef } from "@yunoo/contracts";
import { CircleDotIcon, FolderKanbanIcon } from "~/icons";
import { useGT } from "gt-react";
import {
  cloneElement,
  useState,
  type ComponentPropsWithoutRef,
  type ReactElement,
  type ReactNode,
} from "react";

import { useLinkedIssueTitle } from "~/state/issues";
import { useLinearReference } from "~/state/linearWorkspace";
import { useSharedPullRequestSummary } from "~/state/pullRequests";
import { LinearIcon } from "../Icons";
import { IssueCard, IssueLinkPreview } from "../issue/IssueLinkPreview";
import { LinearStatusIcon } from "../linearIssues/LinearIssueRow";
import { LinkCard } from "../LinkCard";
import { PULL_REQUEST_STATE_PRESENTATION, PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { PullRequestLinkPreview } from "../pullRequest/PullRequestLinkPreview";
import { PreviewCard } from "../ui/preview-card";
import { ChosenTextLink, LinkBadge, useFirstDrawn } from "./LinkBadge";
import { SiteIcon } from "./MarkdownExternalLink";

type LinkElement = ReactElement<ComponentPropsWithoutRef<"a">>;

interface LinkBadgeProps {
  /** The anchor with its handlers, without its text. */
  link: LinkElement;
  href: string;
  environmentId: EnvironmentId | null;
  /** The pull request or issue the app itself can show for this address. */
  pullRequest: PullRequestRef | null;
  issue: IssueRef | null;
  /** Where the link stands in the message's text. */
  place: number | undefined;
}

/**
 * A web link of a message: a badge named by Yunoo, or its author's own text underlined. Mount one
 * per address (`key`): names known when it first shows decide which, so it never turns from one
 * into the other under the reader.
 */
export function MarkdownLinkBadge({
  label,
  isPullRequestHostKnown,
  children,
  ...props
}: LinkBadgeProps & {
  /** `pullRequest` was found by a project's own repository, not taken from the address. */
  isPullRequestHostKnown: boolean;
  /** The link's text as plain text; `children` is the same text as written. */
  label: string;
  children: ReactNode;
}) {
  const { href, environmentId, pullRequest, issue } = props;
  const summary = useSharedPullRequestSummary(
    pullRequest === null ? null : environmentId,
    pullRequest,
  );
  const issueTitle = useLinkedIssueTitle(environmentId, issue);
  const [target] = useState(() =>
    badgeTarget(href, isPullRequestHostKnown ? pullRequest : null, issue),
  );
  const title = target?.kind === "pull-request" ? (summary?.title ?? null) : issueTitle;
  const chosenText = useFirstDrawn(`text ${href} ${label}`, () =>
    target !== null &&
    isLinkTargetLabel(label, href, target, [
      ...(title === null ? [] : [title]),
      ...(target.kind === "linear" ? [target.guess] : []),
    ])
      ? null
      : label,
  );
  // Late, a title would move the message: the badge keeps the name it was first drawn with.
  const shownTitle = useFirstDrawn(`title ${href}`, () => title);

  if (target === null) return cloneElement(props.link, undefined, children);
  if (chosenText !== null) {
    return (
      <ChosenWebLink {...props} target={target}>
        {children}
      </ChosenWebLink>
    );
  }
  switch (target.kind) {
    case "linear":
      return <LinearLinkBadge {...props} target={target} />;
    case "site":
      return <SiteLinkBadge {...props} target={target} />;
    case "pull-request": {
      const state =
        summary === null
          ? null
          : PULL_REQUEST_STATE_PRESENTATION[
              summary.state === "open" && summary.isDraft ? "draft" : summary.state
            ];
      const Icon = state?.Icon ?? PullRequestGlyph.pullRequest;
      return (
        <RepositoryLinkCard
          {...props}
          target={target}
          trigger={
            <LinkBadge
              render={props.link}
              icon={<Icon className={state?.toneClassName ?? "text-muted-foreground"} />}
              name={shownTitle ?? target.repository}
              number={target.number}
              data-markdown-copy={href}
              leavesApp
            />
          }
        />
      );
    }
    case "issue":
      return (
        <RepositoryLinkCard
          {...props}
          target={target}
          trigger={
            <LinkBadge
              render={props.link}
              icon={<CircleDotIcon className="text-muted-foreground" />}
              name={shownTitle ?? target.repository}
              number={target.number}
              data-markdown-copy={href}
              leavesApp
            />
          }
        />
      );
  }
}

/**
 * A self-hosted server's address counts as its host's once the repository of one of the app's
 * projects is on it. Any other keeps its real domain, whatever its path looks like.
 */
function badgeTarget(
  href: string,
  pullRequest: PullRequestRef | null,
  issue: IssueRef | null,
): LinkBadgeTarget | null {
  const target = linkBadgeTarget(href);
  if (target?.kind !== "site") return target;
  if (pullRequest !== null) {
    return {
      kind: "pull-request",
      host: target.host,
      repository: pullRequest.repository,
      number: `#${pullRequest.number}`,
    };
  }
  return issue === null
    ? target
    : { kind: "issue", host: target.host, repository: issue.scope, number: `#${issue.key}` };
}

type RepositoryTarget = Extract<LinkBadgeTarget, { kind: "pull-request" | "issue" }>;

/** The card of a pull request or an issue: read from its host when the app can, on opening only. */
function RepositoryLinkCard({
  trigger,
  target,
  href,
  environmentId,
  pullRequest,
  issue,
}: Omit<LinkBadgeProps, "link" | "place"> & { trigger: LinkElement; target: RepositoryTarget }) {
  const gt = useGT();
  if (environmentId !== null && pullRequest !== null) {
    return (
      <PullRequestLinkPreview
        link={trigger}
        originalUrl={href}
        target={{ environmentId, input: pullRequest }}
        fallback={
          issue === null ? undefined : <IssueCard target={{ environmentId, input: issue }} />
        }
      />
    );
  }
  if (environmentId !== null && issue !== null) {
    return (
      <IssueLinkPreview
        link={trigger}
        originalUrl={href}
        target={{ environmentId, input: issue }}
      />
    );
  }
  const isPullRequest = target.kind === "pull-request";
  const { number } = target;
  return (
    <PreviewCard trigger={trigger}>
      <LinkCard
        icon={isPullRequest ? <PullRequestGlyph.pullRequest /> : <CircleDotIcon />}
        kind={isPullRequest ? gt`Pull request ${{ number }}` : gt`Issue ${{ number }}`}
        title={target.repository}
        note={gt`Yunoo has not read this page.`}
        address={href}
      />
    </PreviewCard>
  );
}

function LinearLinkBadge({
  link,
  href,
  environmentId,
  issue,
  place,
  target,
}: LinkBadgeProps & { target: Extract<LinkBadgeTarget, { kind: "linear" }> }) {
  const gt = useGT();
  const answer = useLinearReference(environmentId, target.reference);
  const isProject = target.reference.type === "project";
  const unnamed = isProject ? gt`Linear project` : gt`Linear issue`;
  const guess = target.guess || unnamed;
  const summary = answer?.summary ?? null;
  const Icon = isProject ? FolderKanbanIcon : LinearIcon;
  const icon = <Icon className="text-linear" />;
  const { number } = target;
  const trigger = (
    <LinkBadge
      render={link}
      icon={icon}
      name={summary?.title ?? guess}
      number={number}
      place={`${place} ${href}`}
      data-markdown-copy={href}
      leavesApp
    />
  );
  const note =
    summary !== null
      ? null
      : answer === null
        ? gt`Name read from the address.`
        : answer.connected
          ? gt`Name read from the address. This page is not in Yunoo's copy of Linear.`
          : gt`Name read from the address. Linear is not connected.`;
  // The app reads an issue of a workspace it is bound to, even one its copy does not hold.
  if (summary === null && environmentId !== null && issue !== null) {
    return (
      <IssueLinkPreview
        link={trigger}
        originalUrl={href}
        target={{ environmentId, input: issue }}
        note={note}
      />
    );
  }
  const status = summary?.status?.name;
  const details = [status, summary?.person, summary?.project].filter(Boolean).join(" · ");
  return (
    <PreviewCard trigger={trigger}>
      <LinkCard
        icon={icon}
        kind={number === null ? unnamed : `${unnamed} · ${number}`}
        title={summary?.title ?? guess}
        details={details}
        detailsIcon={
          summary?.status ? (
            <LinearStatusIcon type={summary.status.type} color={summary.status.color} />
          ) : null
        }
        note={note}
        address={href}
      />
    </PreviewCard>
  );
}

function SiteLinkBadge({
  link,
  href,
  target,
}: LinkBadgeProps & { target: Extract<LinkBadgeTarget, { kind: "site" }> }) {
  const gt = useGT();
  const icon = <SiteIcon host={target.host} />;
  return (
    <PreviewCard
      trigger={
        <LinkBadge
          render={link}
          icon={icon}
          name={target.name}
          data-markdown-copy={href}
          leavesApp
        />
      }
    >
      <LinkCard icon={icon} kind={gt`Website`} title={target.host} address={href} />
    </PreviewCard>
  );
}

function ChosenWebLink({
  children,
  target,
  ...props
}: LinkBadgeProps & { target: LinkBadgeTarget; children: ReactNode }) {
  const gt = useGT();
  const trigger = <ChosenTextLink render={props.link}>{children}</ChosenTextLink>;
  if (target.kind === "pull-request" || target.kind === "issue") {
    return <RepositoryLinkCard {...props} trigger={trigger} target={target} />;
  }
  const host = target.kind === "linear" ? "linear.app" : target.host;
  return (
    <PreviewCard trigger={trigger}>
      <LinkCard
        icon={<SiteIcon host={host} />}
        kind={gt`This link leads to`}
        title={host}
        address={props.href}
      />
    </PreviewCard>
  );
}
