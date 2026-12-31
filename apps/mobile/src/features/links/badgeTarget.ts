import { resolveChangeRequestLinkTarget } from "@yunoo/client-runtime/change-request-links";
import { resolveIssueLinkTarget } from "@yunoo/client-runtime/issue-links";
import { linkBadgeTarget, type LinkBadgeTarget } from "@yunoo/client-runtime/link-badges";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";
import type { EnvironmentId, IssueRef, ProjectId, PullRequestRef } from "@yunoo/contracts";

export type LinkProject = Pick<EnvironmentProject, "id" | "environmentId" | "repositoryIdentity">;

/** Where the messages with these links are read. */
export interface LinkBadgePlace {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly projects: ReadonlyArray<LinkProject>;
}

export interface WebLink {
  readonly target: LinkBadgeTarget;
  /** What the app itself can read of it. */
  readonly pullRequest: PullRequestRef | null;
  readonly issue: IssueRef | null;
}

/**
 * What a web address is. A self-hosted server's counts as its host's only once the repository of a
 * project is on it; any other keeps its real domain, whatever its path looks like.
 */
export function resolveWebLink(href: string, place: LinkBadgePlace): WebLink | null {
  const target = linkBadgeTarget(href);
  if (target === null) return null;
  const { environmentId } = place;
  const change = resolveChangeRequestLinkTarget({
    url: href,
    projects: place.projects,
    configLoaded: () => true,
    environmentId,
    ...(place.projectId === null ? {} : { projectId: place.projectId }),
    lendHostProject: true,
  });
  const pullRequest: PullRequestRef | null =
    change === null
      ? null
      : {
          projectId: change.project.id,
          repository: change.repository,
          number: change.number,
          ...(change.host === undefined ? {} : { host: change.host }),
        };
  const issue =
    resolveIssueLinkTarget({
      url: href,
      projects: place.projects.filter((project) => project.environmentId === environmentId),
      preferredProjectId: place.projectId ?? undefined,
    })?.ref ?? null;
  if (target.kind !== "site") return { target, pullRequest, issue };
  // A project without a known repository lends itself to any host, so it proves nothing.
  if (pullRequest !== null && change?.project.repositoryIdentity) {
    const { repository, number } = pullRequest;
    return {
      target: { kind: "pull-request", host: target.host, repository, number: `#${number}` },
      pullRequest,
      issue: null,
    };
  }
  if (issue !== null) {
    return {
      target: {
        kind: "issue",
        host: target.host,
        repository: issue.scope,
        number: `#${issue.key}`,
      },
      pullRequest: null,
      issue,
    };
  }
  return { target, pullRequest: null, issue: null };
}
