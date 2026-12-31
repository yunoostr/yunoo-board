import {
  EnvironmentId,
  ProjectId,
  type RepositoryIdentity,
  SourceControlProviderKind,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { type LinkProject, resolveWebLink } from "./badgeTarget";

const environmentId = EnvironmentId.make("env");

const project = (id: string, remoteUrl: string | null, provider = "github"): LinkProject => ({
  id: ProjectId.make(id),
  environmentId,
  repositoryIdentity:
    remoteUrl === null
      ? null
      : ({
          canonicalKey: remoteUrl.replace("https://", ""),
          locator: { source: "git-remote", remoteName: "origin", remoteUrl },
          provider: SourceControlProviderKind.make(provider),
        } satisfies RepositoryIdentity),
});

const read = (href: string, ...projects: ReadonlyArray<LinkProject>) =>
  resolveWebLink(href, { environmentId, projectId: projects[0]?.id ?? null, projects });

describe("resolveWebLink", () => {
  it("keeps the real domain of a site that only looks like a host", () => {
    const fakes = [
      "https://github.com.evil.example/acme/site/pull/48",
      "https://gitlab.evil.example/acme/site/-/merge_requests/48",
      "https://evil.example/acme/site/pull/48",
      "https://evil.example/acme/site/issues/31",
      "https://github.com.evil.example/acme/site/issues/31",
      "https://linear.app.evil.example/acme/issue/ENG-12/fix",
    ];
    for (const href of fakes) {
      const { host } = new URL(href);
      for (const projects of [
        [],
        [project("no-repository", null)],
        [project("site", "https://github.com/acme/site")],
      ]) {
        expect(read(href, ...projects)).toMatchObject({
          target: { kind: "site", host },
          pullRequest: null,
          issue: null,
        });
      }
    }
  });

  it("reads a self-hosted server once a project's repository is on it", () => {
    const href = "https://git.acme.example/web/site/-/merge_requests/48";
    expect(
      read(href, project("site", "https://git.acme.example/web/site", "gitlab")),
    ).toMatchObject({
      target: {
        kind: "pull-request",
        host: "git.acme.example",
        repository: "web/site",
        number: "#48",
      },
    });
    expect(read(href)?.target.kind).toBe("site");
  });

  it("reads what the app can open of a public host", () => {
    const site = project("site", "https://github.com/acme/site");
    expect(read("https://github.com/acme/site/pull/48", site)).toMatchObject({
      target: { kind: "pull-request", number: "#48" },
      pullRequest: { projectId: "site", repository: "acme/site", number: 48 },
    });
    expect(read("https://github.com/acme/site/issues/31", site)?.target.kind).toBe("issue");
  });

  it("leaves what is not a web page", () => {
    expect(read("mailto:nour@acme.example")).toBeNull();
    expect(read("/home/me/site/index.ts")).toBeNull();
  });
});
