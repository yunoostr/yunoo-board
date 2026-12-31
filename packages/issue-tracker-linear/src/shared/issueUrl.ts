import { IssueTrackerKind } from "@yunoo/contracts";

export const LINEAR_KIND = IssueTrackerKind.make("linear");
export const LINEAR_HOST = "linear.app";

/** `https://linear.app/<workspace>/issue/<TEAM>-<n>[/<slug>]`, keeping the workspace. */
export function parseLinearIssueUrl(url: URL) {
  if (url.protocol !== "https:" || url.host.toLowerCase() !== LINEAR_HOST) return null;
  const [, workspace, resource, key] = url.pathname.split("/");
  if (!workspace || resource !== "issue" || key === undefined) return null;
  const scope = /^([A-Z][A-Z0-9_]*)-[1-9][0-9]*$/.exec(key)?.[1];
  return scope === undefined ? null : { host: LINEAR_HOST, workspace, scope, key };
}

/**
 * `https://linear.app/<workspace>/project/<name>-<id>[/<tab>]`. The name in the address follows
 * the project's; `id`, its twelve hex digits, never changes.
 */
export function parseLinearProjectUrl(url: URL) {
  if (url.protocol !== "https:" || url.host.toLowerCase() !== LINEAR_HOST) return null;
  const [, workspace, resource, segment] = url.pathname.split("/");
  if (!workspace || resource !== "project" || segment === undefined) return null;
  const match = /^(?:(.*)-)?([0-9a-f]{12})$/.exec(segment);
  return match === null ? null : { workspace, slug: match[1] ?? "", id: match[2]! };
}
