import { DEMO_GIT_HOST } from "@yunoo/client-runtime/connection";
import { EnvironmentId, ProjectId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  nativePullRequestDestination,
  pullRequestCandidateForIssueLink,
} from "./pullRequestNavigation";

const ref = { projectId: ProjectId.make("project-1"), host: "github.com", scope: "acme/app" };

describe("pullRequestCandidateForIssueLink", () => {
  it("offers a pull request only where the host numbers issues and pull requests together", () => {
    expect(
      pullRequestCandidateForIssueLink("https://github.com/acme/app/issues/12", {
        ...ref,
        key: "12",
      }),
    ).toEqual({
      target: { projectId: "project-1", host: "github.com", repository: "acme/app", number: 12 },
      navigationUrl: undefined,
    });
    expect(
      pullRequestCandidateForIssueLink("https://gitlab.com/acme/app/-/issues/12", {
        ...ref,
        host: "gitlab.com",
        key: "12",
      }),
    ).toBeNull();
    expect(
      pullRequestCandidateForIssueLink("https://dev.azure.com/acme/app/_workitems/edit/12", {
        ...ref,
        host: "dev.azure.com",
        key: "12",
      }),
    ).toBeNull();
  });
});

describe("nativePullRequestDestination", () => {
  const destination = (environmentId: string, url: string) =>
    nativePullRequestDestination(
      url,
      { environmentId, projectId: "project-1" },
      [
        {
          id: ProjectId.make("project-1"),
          environmentId: EnvironmentId.make(environmentId),
          repositoryIdentity: null,
        },
      ],
      () => true,
    );

  it("leaves to the browser the pull requests the demo does not hold", () => {
    const real = "https://github.com/acme/app/pull/12";
    expect(destination("studio", real)).toMatchObject({ repository: "acme/app", number: 12 });
    expect(destination("yunoo-demo", real)).toBeNull();
    expect(destination("yunoo-demo", `https://${DEMO_GIT_HOST}.example.com/a/b/pull/1`)).toBeNull();
  });
});
