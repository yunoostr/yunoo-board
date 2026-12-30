import { createMemoryHistory } from "@tanstack/react-router";
import {
  type PullRequestDetail,
  type PullRequestListInput,
  type PullRequestListResult,
  SourceControlProviderKind,
  WS_METHODS,
} from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// Its first transform takes seconds: importing it here keeps that out of the test's timeout.
import "~/components/pullRequest/PullRequestsPage";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  answerRpc,
  type FakeDriver,
  installFakeEnvironment,
  PROJECT_ID,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

// The socket is the only fake layer.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

// A page reads the setting once, as it loads, and these tests share one page.
const design = vi.hoisted(() => ({ isNew: true }));
vi.mock("~/hooks/useNewDesign", () => ({
  isNewDesign: () => design.isNew,
  useNewDesign: () => design.isNew,
}));

const github = SourceControlProviderKind.make("github");
const author = { login: "nour", name: "Nour", avatarUrl: null };
const pullRequest = {
  provider: github,
  projectId: PROJECT_ID,
  projectTitle: "render",
  repository: "pottery/render",
  number: 42,
  title: "Add the sign-up page",
  url: "https://github.com/pottery/render/pull/42",
  author,
  headBranch: "sign-up",
  baseBranch: "main",
  state: "open",
  isDraft: false,
  mergeability: "mergeable",
  additions: 12,
  deletions: 3,
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-02T00:00:00.000Z",
  labels: [],
} as const;

const list = ({ involvement }: PullRequestListInput): PullRequestListResult => ({
  viewers: { "github.com": "nour" },
  providers: [
    {
      host: "github.com",
      kind: github,
      searchesOnHost: true,
      actions: ["merge", "close"],
      projectCount: 1,
      configured: true,
      detail: null,
    },
  ],
  entries:
    involvement === "reviewing"
      ? []
      : [{ ...pullRequest, host: "github.com", viewerReviewRequested: false }],
  errors: [],
  truncated: false,
  nextCursors: {},
});

const detail = {
  ...pullRequest,
  workspaceRoot: "/workspace/render",
  body: "Anyone can book a seat.",
  changedFiles: 1,
  headSha: "a".repeat(40),
  mergedAt: null,
  closedAt: null,
  reviewers: [],
  viewer: "nour",
  baseComparison: "up-to-date",
  behindBy: 0,
  autoMergeEnabled: false,
  checks: [],
  mergeCapabilities: { merge: true, squash: true, rebase: false },
  capabilities: {
    diff: true,
    comment: true,
    actions: ["merge", "close"],
    mergeMethods: ["squash"],
    updateMethods: [],
    search: true,
    reactions: false,
    stacks: false,
    checksAlwaysReport: true,
    review: { inlineComment: true, reply: true, resolve: true, verdicts: ["comment"] },
    reviewers: { request: false, listCandidates: false },
    edit: { changeRequest: false, comment: false },
  },
  viewerPermissions: {
    actions: ["merge", "close"],
    comment: true,
    resolve: true,
    verdicts: ["comment"],
    requestReviewers: false,
    updateMethods: [],
  },
} satisfies PullRequestDetail;

it.each([
  { name: "new", isNew: true },
  { name: "previous", isNew: false },
])("opens a pull request from the list in the $name design", async ({ isNew }) => {
  design.isNew = isNew;
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    newDesignEnabled: isNew,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1440, 900);
  using _list = answerRpc(WS_METHODS.pullRequestsList, (input: PullRequestListInput) =>
    Effect.succeed(list(input)),
  );
  using _detail = answerRpc(WS_METHODS.pullRequestsDetail, () => Effect.succeed(detail));
  using _environment = installFakeEnvironment([]);
  const router = getRouter(createMemoryHistory({ initialEntries: ["/pull-requests"] }));
  await router.load();
  // AppRoot brings its own router.
  await using _app = await render(<AppRoot router={router} />, { router: false });

  await page.getByText(pullRequest.title).first().click();

  // Values made anew at each render once sent the page into an endless render here.
  await expect.element(page.getByText(detail.body)).toBeVisible();
  await expect.element(page.getByText(pullRequest.title).first()).toBeVisible();
});
