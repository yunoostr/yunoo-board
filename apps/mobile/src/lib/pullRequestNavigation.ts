import { parsePullRequestAnchor } from "@yunoo/shared/pullRequestAnchor";
import { resolveChangeRequestLinkTarget } from "@yunoo/client-runtime/change-request-links";
import { DEMO_GIT_HOST, isDemoEnvironment } from "@yunoo/client-runtime/connection";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";
import { EnvironmentId, ProjectId, type IssueRef } from "@yunoo/contracts";

/** The demo holds its own pull requests, and can read none of a real host. */
const isOutOfDemo = (url: string, environmentId: string) =>
  isDemoEnvironment(environmentId) && !url.startsWith(`https://${DEMO_GIT_HOST}/`);

/** The PullRequest route for a change request link from a project, or null for the browser. */
export function nativePullRequestDestination(
  url: string,
  context: { environmentId: string; projectId: string } | null,
  projects: ReadonlyArray<Pick<EnvironmentProject, "id" | "environmentId" | "repositoryIdentity">>,
  configLoaded: (environmentId: EnvironmentId) => boolean,
) {
  if (!context || isOutOfDemo(url, context.environmentId)) return null;
  const target = resolveChangeRequestLinkTarget({
    url,
    projects,
    configLoaded,
    environmentId: EnvironmentId.make(context.environmentId),
    projectId: ProjectId.make(context.projectId),
    lendHostProject: true,
  });
  if (target === null) return null;
  return {
    environmentId: context.environmentId,
    projectId: String(target.project.id),
    repository: target.repository,
    number: target.number,
    ...(parsePullRequestAnchor(url) ? { navigationUrl: url } : {}),
    ...(target.host === undefined ? {} : { host: target.host }),
  };
}

/**
 * The pull request an issue link may name instead, on a host that numbers both in one sequence
 * and writes every `#12` through its issue route. Null elsewhere. Only a candidate to read.
 */
export function pullRequestCandidateForIssueLink(
  url: string,
  ref: Pick<IssueRef, "projectId" | "host" | "scope" | "key">,
) {
  const candidateUrl = sourceControlClients.changeRequestUrlFromReferenceAutolink(url);
  const number = Number(ref.key);
  if (candidateUrl === null || !Number.isInteger(number) || number <= 0) return null;
  return {
    target: {
      projectId: ref.projectId,
      ...(ref.host === undefined ? {} : { host: ref.host }),
      repository: ref.scope,
      number,
    },
    navigationUrl: parsePullRequestAnchor(candidateUrl) ? candidateUrl : undefined,
  };
}
