import * as Cause from "effect/Cause";
import type { ReactElement } from "react";
import { AsyncResult } from "effect/reactivity";
import { PULL_REQUEST_ACTIVITY_STALE_TIME_MS } from "@yunoo/client-runtime/state/pull-requests";
import { scopedProjectKey } from "@yunoo/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  EnvironmentId,
  ProjectId,
  SourceControlProviderKind,
  ThreadId,
  type PullRequestDetailView,
} from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { ToastProvider } from "~/components/ui/toast";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { readPendingWorkspaceDefault } from "~/lib/draftWorkspaceDefaults";
import { act, render } from "../../../test/render";

const { command, executeQuery, newThread, permissions, prepareThread, reads, shown } = vi.hoisted(
  () => ({
    command: vi.fn(),
    executeQuery: vi.fn(),
    newThread: vi.fn(),
    permissions: { checkout: true, operate: true },
    prepareThread: vi.fn(),
    reads: { diff: [] as unknown[] },
    shown: { detail: null as PullRequestDetailView | null },
  }),
);

vi.mock(import("@yunoo/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  executeAtomQuery: ((...args: unknown[]) => executeQuery(...args)) as never,
}));

vi.mock(import("~/hooks/useHandleNewThread"), () => ({
  useNewThreadHandler: (() => newThread) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: (_environmentId: unknown, scope: unknown) =>
    scope === AuthOrchestrationOperateScope ? permissions.operate : permissions.checkout,
  readEnvironmentScope: (_environmentId: unknown, scope: unknown) =>
    scope === AuthOrchestrationOperateScope ? permissions.operate : permissions.checkout,
}));
vi.mock(import("~/state/sourceControlActions"), async (original) => ({
  ...(await original()),
  usePreparePullRequestThreadAction: (() => ({
    isAllowed: permissions.checkout,
    run: prepareThread,
    error: null,
  })) as never,
}));
vi.mock(import("./usePullRequestDetail"), async (original) => ({
  ...(await original()),
  usePullRequestDetail: (() => ({
    canWriteSourceControl: permissions.checkout,
    detailQuery: { isPending: false, refresh: vi.fn() },
    activityQuery: { isPending: false, refresh: vi.fn(), error: null, dataUpdatedAt: 100 },
    activity: null,
    sharedSummary: shown.detail,
    coreDetail: shown.detail,
    detail: shown.detail,
  })) as never,
}));
vi.mock(import("~/state/usePullRequestStack"), async (original) => ({
  ...(await original()),
  usePullRequestStack: (() => ({
    data: null,
    isFresh: true,
    isPending: false,
    error: null,
    refresh: vi.fn(),
  })) as never,
}));
vi.mock(import("~/state/pullRequests"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    pullRequestEnvironment: {
      ...actual.pullRequestEnvironment,
      diff: ((target: unknown) => {
        reads.diff.push(target);
        return actual.pullRequestEnvironment.diff(target as never);
      }) as never,
    },
  };
});
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => command) as never,
}));
import { BackgroundThreadContext } from "../chat/backgroundThread";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { AppFrameContext } from "../new-design/appFrameSlots";
import { SidebarProvider } from "../ui/sidebar";
import { useGuideRunStore } from "./guide/guideRunStore";
import { PullRequestDetailPanel } from "./PullRequestDetailPanel";
import { usePullRequestReviewStore } from "./pullRequestReviewStore";

const detail: PullRequestDetailView = {
  provider: SourceControlProviderKind.make("github"),
  projectId: ProjectId.make("project"),
  projectTitle: "Project",
  workspaceRoot: "/workspace",
  repository: "owner/repo",
  number: 1,
  title: "Test pull request",
  body: "Original description",
  url: "https://github.com/owner/repo/pull/1",
  author: { login: "author", name: null, avatarUrl: null },
  viewer: "author",
  state: "open",
  isDraft: false,
  mergeability: "conflicting",
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  headBranch: "feature",
  baseBranch: "main",
  createdAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:00:00Z",
  mergedAt: null,
  closedAt: null,
  reviewers: [],
  labels: [],
  checks: [{ name: "Unit tests", status: "success", description: null, url: null }],
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  reviewThreads: [],
  commits: [],
  mergeCapabilities: { merge: false, squash: false, rebase: false },
  capabilities: {
    diff: true,
    comment: false,
    search: true,
    actions: [],
    mergeMethods: [],
    review: { inlineComment: false, reply: false, resolve: false, verdicts: [] },
    reviewers: { request: false, listCandidates: false },
    edit: { changeRequest: true, comment: false },
  },
  viewerPermissions: {
    actions: [],
    comment: false,
    resolve: false,
    verdicts: [],
    requestReviewers: false,
  },
};

const environmentId = EnvironmentId.make("environment");
const draftId = DraftId.make("conflicts-draft");
const panel = (
  attach = false,
  reference = detail,
  shortcutsEnabled = false,
  tabOnPage = false,
  revealUrl?: string,
) => (
  <PullRequestDetailPanel
    environmentId={environmentId}
    reference={reference}
    context="page"
    tabOnPage={tabOnPage}
    shortcutsEnabled={shortcutsEnabled}
    getShortcutContext={() => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: false,
      isWeb: true,
      isDesktop: false,
    })}
    {...(attach ? { composerDraftTarget: draftId } : {})}
    {...(revealUrl === undefined ? {} : { revealUrl })}
  />
);

function setup() {
  permissions.checkout = true;
  permissions.operate = true;
  reads.diff = [];
  shown.detail = detail;
  command.mockReset();
  executeQuery.mockReset();
  newThread.mockReset();
  prepareThread.mockReset();
  appAtomRegistry.set(
    pullRequestEnvironment.activity({ environmentId, input: detail }),
    AsyncResult.initial(false),
  );
  useComposerDraftStore.setState({ draftsByThreadKey: {} });
  useGuideRunStore.setState(useGuideRunStore.getInitialState());
}

it.each([AuthSourceControlWriteScope, AuthOrchestrationOperateScope])(
  "disables conflict checkout when the connection loses %s",
  async (scope) => {
    setup();
    await using screen = await render(panel());
    const resolve = screen.getByRole("button", { name: "Resolve conflicts" });
    await expect.element(resolve).toBeEnabled();
    if (scope === AuthSourceControlWriteScope) permissions.checkout = false;
    else permissions.operate = false;
    await screen.rerender(panel());
    await expect.element(resolve).toBeDisabled();
  },
);

it("keeps a merge and a review on the head the reader was shown until they load new commits", async () => {
  setup();
  command.mockResolvedValue({ _tag: "Success", value: undefined });
  const at = (headSha: string): PullRequestDetailView => ({
    ...detail,
    headSha,
    mergeability: "mergeable",
    mergeCapabilities: { merge: false, squash: true, rebase: false },
    capabilities: {
      ...detail.capabilities,
      actions: ["merge"],
      mergeMethods: ["squash"],
      review: { ...detail.capabilities.review, verdicts: ["approve"] },
    },
    viewerPermissions: { ...detail.viewerPermissions, actions: ["merge"], verdicts: ["approve"] },
  });
  const sent = (key: "action" | "verdict") =>
    command.mock.calls.flatMap(([call]) =>
      call?.input?.[key] === undefined ? [] : [call.input.expectedHeadSha],
    );
  const merge = async () => {
    await screen.getByRole("button", { name: "Squash and merge" }).click();
    await screen.getByRole("button", { name: "Confirm merge?" }).click();
  };
  shown.detail = at("shown-head");
  await using screen = await render(panel());
  await expect.element(screen.getByRole("button", { name: "Squash and merge" })).toBeVisible();
  // A background refresh brings a push the reader has not looked at.
  shown.detail = at("pushed-head");
  await screen.rerender(panel());
  await expect.element(screen.getByText(/still applies to shown-h/)).toBeVisible();
  await merge();
  await screen.getByRole("button", { name: "Review pull request" }).click();
  // The composer popup is portalled outside the rendered tree.
  await page.getByRole("button", { name: "Submit review" }).click();
  await vi.waitFor(() => expect(sent("verdict")).toEqual(["shown-head"]));
  expect(sent("action")).toEqual(["shown-head"]);

  // The pin moves once the reload has been asked of the host, not at the click.
  const reload = Promise.withResolvers<{ _tag: "Success"; value: undefined }>();
  command.mockImplementation((call) =>
    call?.input?.reference === undefined
      ? Promise.resolve({ _tag: "Success", value: undefined })
      : reload.promise,
  );
  await screen.getByRole("button", { name: "Load new commits" }).click();
  await merge();
  await vi.waitFor(() => expect(sent("action")).toEqual(["shown-head", "shown-head"]));
  reload.resolve({ _tag: "Success", value: undefined });
  await expect.element(screen.getByText(/still applies to/)).not.toBeInTheDocument();
  await merge();
  await vi.waitFor(() =>
    expect(sent("action")).toEqual(["shown-head", "shown-head", "pushed-head"]),
  );
});

it("stops a detail-panel checkout handoff when its loading toast is dismissed", async () => {
  setup();
  const checkoutDraftId = DraftId.make("detail-dismiss-draft");
  const checkoutThreadId = ThreadId.make("detail-dismiss-thread");
  const prepared = Promise.withResolvers<{
    _tag: "Success";
    value: {
      branch: string;
      worktreePath: string;
      isOnPullRequestHead: boolean;
      pullRequest: { url: string };
    };
  }>();
  newThread.mockImplementation(async (projectRef) => {
    useComposerDraftStore
      .getState()
      .setLogicalProjectDraftThreadId(scopedProjectKey(projectRef), projectRef, checkoutDraftId, {
        threadId: checkoutThreadId,
      });
    return { draftId: checkoutDraftId, threadId: checkoutThreadId };
  });
  prepareThread.mockReturnValueOnce(prepared.promise);

  await using screen = await render(<ToastProvider>{panel()}</ToastProvider>);
  const resolve = screen.getByRole("button", { name: "Resolve conflicts" });
  await userEvent.click(resolve);
  const toast = page.getByRole("dialog", { name: "Preparing the pull request checkout..." });
  await expect.element(toast).toBeVisible();
  await vi.waitFor(() => {
    expect(prepareThread).toHaveBeenCalledTimes(1);
  });
  const waitingSend = readPendingWorkspaceDefault(checkoutDraftId);
  expect(waitingSend).not.toBeNull();
  await userEvent.click(toast.getByText("Preparing the pull request checkout..."));
  await expect.element(toast).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(toast).not.toBeInTheDocument();
  await expect(waitingSend).resolves.toBe(false);
  expect(readPendingWorkspaceDefault(checkoutDraftId)).toBeNull();

  await act(async () => {
    prepared.resolve({
      _tag: "Success",
      value: {
        branch: "feature",
        worktreePath: "/workspace-worktrees/feature",
        isOnPullRequestHead: true,
        pullRequest: { url: detail.url },
      },
    });
    await prepared.promise;
  });

  await expect.element(resolve).toBeEnabled();
  await vi.waitFor(() => {
    expect(
      useComposerDraftStore.getState().getDraftSession(checkoutDraftId)?.branch ?? null,
    ).toBeNull();
    expect(useComposerDraftStore.getState().getComposerDraft(checkoutDraftId)?.prompt ?? "").toBe(
      "",
    );
  });
});

it("does not request a host refresh for a missing reveal anchor while the thread is hidden", async () => {
  setup();
  command.mockResolvedValue({ _tag: "Success", value: undefined });
  const revealUrl = `${detail.url}#issuecomment-999`;
  const view = (background: boolean) => (
    <BackgroundThreadContext value={background}>
      {panel(false, detail, false, false, revealUrl)}
    </BackgroundThreadContext>
  );

  await using screen = await render(view(true));
  await act(async () => {
    await Promise.resolve();
  });
  expect(command).not.toHaveBeenCalled();

  // Becoming visible enables activity loading and checks the host once when the item is absent.
  await screen.rerender(view(false));
  await vi.waitFor(() => {
    expect(command).toHaveBeenCalledTimes(1);
  });
});

it("surfaces activity load failure on Fix findings, refreshes expired cached activity, and keeps retries working", async () => {
  setup();
  const now = 100_000;
  using _now = vi.spyOn(Date, "now").mockReturnValue(now);
  const activityAtom = pullRequestEnvironment.activity({ environmentId, input: detail });
  const freshFindingActivity = {
    comments: [],
    commentCount: 1,
    commentsTruncated: false,
    reviewThreads: [
      {
        id: "thread-1",
        path: "src/app.ts",
        line: 5,
        side: "right" as const,
        isResolved: false,
        isOutdated: false,
        comments: [
          {
            id: "comment-1",
            author: { login: "reviewer", name: null, avatarUrl: null },
            body: "fix null guard",
            createdAt: "2026-09-01T00:00:00Z",
            url: null,
          },
        ],
      },
    ],
    commits: [],
  };
  const emptyActivity = {
    comments: [],
    commentCount: 0,
    commentsTruncated: false,
    reviewThreads: [],
    commits: [],
  };
  executeQuery
    .mockResolvedValueOnce({
      _tag: "Failure",
      cause: Cause.fail(new Error("Host rate limited")),
    })
    .mockResolvedValueOnce({
      _tag: "Success",
      value: freshFindingActivity,
    })
    .mockResolvedValueOnce({
      _tag: "Success",
      value: emptyActivity,
    });

  await using screen = await render(<ToastProvider>{panel(true)}</ToastProvider>);
  const openActions = () =>
    screen.getByRole("button", { name: "More pull request actions" }).click();

  // First click: activity fetch fails -> error toast shown, no empty handoff written, action stays retryable.
  await openActions();
  await page.getByRole("menuitem", { name: "Fix findings in this thread" }).click();
  await expect.element(page.getByText("Could not load pull request activity")).toBeVisible();
  await expect.element(page.getByText("Host rate limited")).toBeVisible();
  expect(useComposerDraftStore.getState().getComposerDraft(draftId)?.prompt ?? "").toBe("");

  // Second click with expired cached success: forces a refresh instead of reusing stale cached activity.
  appAtomRegistry.set(
    activityAtom,
    AsyncResult.success(emptyActivity, { timestamp: now - PULL_REQUEST_ACTIVITY_STALE_TIME_MS }),
  );
  await openActions();
  const retryItem = page.getByRole("menuitem", { name: "Fix findings in this thread" });
  await expect.element(retryItem).toBeVisible();
  await retryItem.click();
  await vi.waitFor(() => {
    const draft = useComposerDraftStore.getState().getComposerDraft(draftId);
    expect(draft?.prompt).toContain(detail.url);
    expect(draft?.reviewComments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          filePath: "src/app.ts",
          text: "reviewer: fix null guard",
        }),
      ]),
    );
  });
  expect(executeQuery).toHaveBeenNthCalledWith(
    2,
    appAtomRegistry,
    activityAtom,
    expect.objectContaining({ refresh: true }),
  );

  // Third click with fresh cached success: reuses the fresh cache without forcing refresh.
  appAtomRegistry.set(
    activityAtom,
    AsyncResult.success(emptyActivity, {
      timestamp: now - PULL_REQUEST_ACTIVITY_STALE_TIME_MS + 1,
    }),
  );
  useComposerDraftStore.setState({ draftsByThreadKey: {} });
  await openActions();
  await page.getByRole("menuitem", { name: "Fix findings in this thread" }).click();
  await vi.waitFor(() => {
    const draft = useComposerDraftStore.getState().getComposerDraft(draftId);
    expect(draft?.prompt).toContain(detail.url);
  });
  expect(executeQuery).toHaveBeenNthCalledWith(
    3,
    appAtomRegistry,
    activityAtom,
    expect.objectContaining({ refresh: false }),
  );
});

const inFrame = (content: ReactElement) => (
  <AppFrameContext
    value={{
      topRow: null,
      tools: null,
      coverRow: null,
      page: null,
      list: null,
      setListTitle: () => undefined,
    }}
  >
    <SidebarProvider>{content}</SidebarProvider>
  </AppFrameContext>
);

const everythingAllowed: PullRequestDetailView = {
  ...detail,
  headSha: "shown-head",
  mergeability: "mergeable",
  mergeCapabilities: { merge: true, squash: true, rebase: false },
  capabilities: {
    ...detail.capabilities,
    actions: ["merge", "close", "draft", "ready", "enable-auto-merge"],
    mergeMethods: ["merge", "squash"],
    review: { ...detail.capabilities.review, verdicts: ["approve"] },
  },
  viewerPermissions: {
    ...detail.viewerPermissions,
    actions: ["merge", "close", "draft", "ready", "enable-auto-merge"],
    verdicts: ["approve"],
  },
};

/** The names in the open menus, without their hints and shortcuts. */
const menuNames = () =>
  [...document.querySelectorAll("[role^=menuitem]")].map(
    (item) => item.getAttribute("aria-label") ?? item.textContent,
  );

it("keeps every action of the menu in the new design", async () => {
  setup();
  shown.detail = everythingAllowed;
  const names = async (framed: boolean) => {
    await using screen = await render(framed ? inFrame(panel()) : panel());
    await screen.getByRole("button", { name: "More pull request actions" }).click();
    await expect.element(page.getByRole("menuitem", { name: /^Copy link|^More/ })).toBeVisible();
    if (framed) {
      await page.getByRole("menuitem", { name: "More actions" }).click();
      await expect.element(page.getByRole("menuitem", { name: /^Copy link/ })).toBeVisible();
    }
    return menuNames();
  };
  const renamed = new Map([["Enable auto-merge", "Merge once everything is green"]]);
  const current = (await names(false)).map((name) =>
    (renamed.get(name) ?? name).replace(/^Ask a question/, "Ask a bot"),
  );
  const framed = await names(true);
  expect(current.length).toBeGreaterThan(8);
  expect(current.filter((name) => !framed.includes(name))).toEqual([]);
});

it("merges from the new design's header after the same confirmation", async () => {
  setup();
  command.mockResolvedValue({ _tag: "Success", value: undefined });
  shown.detail = everythingAllowed;
  await using screen = await render(inFrame(panel()));
  const actions = () =>
    command.mock.calls.flatMap(([call]) =>
      call?.input?.action === undefined
        ? []
        : [[call.input.action, call.input.mergeMethod, call.input.expectedHeadSha]],
    );
  await screen
    .getByRole("button", { name: /^(Squash and merge|Create a merge commit|Merge)/ })
    .click();
  expect(actions()).toEqual([]);
  await screen.getByRole("button", { name: "Confirm merge?" }).click();
  await vi.waitFor(() => expect(actions()).toHaveLength(1));
  expect(actions()[0]?.[0]).toBe("merge");
  expect(actions()[0]?.[2]).toBe("shown-head");
  await expect.element(screen.getByRole("button", { name: "Give my opinion" })).toBeVisible();
});

const colette = { login: "colette", name: null, avatarUrl: null };
/** A pull request the reader can say something about: a remark on the code, and changes. */
const underReview: PullRequestDetailView = {
  ...everythingAllowed,
  labels: [{ name: "boutique", color: null, description: null }],
  commits: [
    { oid: "aaaaaaaaaa", messageHeadline: "Count the places", authors: [colette] },
    { oid: "bbbbbbbbbb", messageHeadline: "Tell each person", authors: [colette] },
  ].map((commit, index) => ({ ...commit, committedDate: `2026-09-01T1${index}:00:00Z` })),
  reviewThreads: [
    {
      id: "thread-1",
      path: "src/places.ts",
      line: 26,
      side: "right",
      isResolved: false,
      isOutdated: false,
      comments: [
        {
          id: "remark-1",
          author: colette,
          body: "The same address enters twice.",
          createdAt: "2026-09-01T12:00:00Z",
          url: "https://github.com/owner/repo/pull/1#discussion_r1",
        },
      ],
    },
  ],
  capabilities: {
    ...everythingAllowed.capabilities,
    comment: true,
    labels: true,
    review: {
      ...everythingAllowed.capabilities.review,
      reply: true,
      verdicts: ["comment", "approve", "request-changes"],
    },
  },
  viewerPermissions: {
    ...everythingAllowed.viewerPermissions,
    comment: true,
    verdicts: ["comment", "approve", "request-changes"],
  },
};
const sentInputs = () => command.mock.calls.flatMap(([call]) => (call?.input ? [call.input] : []));

function setupReview() {
  setup();
  usePullRequestReviewStore.setState(usePullRequestReviewStore.getInitialState());
  command.mockResolvedValue({ _tag: "Success", value: undefined });
  shown.detail = underReview;
}

it("keeps a comment and an answer being written from one tab to another", async () => {
  setupReview();
  await using screen = await render(inFrame(panel()));
  const comment = screen.getByRole("textbox", { name: "Comment" });
  await userEvent.fill(comment, "Half a comment");
  await screen.getByRole("button", { name: "Reply" }).click();
  const answer = screen.getByRole("textbox", { name: "Reply" });
  await userEvent.fill(answer, "Half an answer");

  // The Timeline has the same field, and the Code tab has none.
  await screen.getByRole("tab", { name: "Timeline" }).click();
  await expect.element(comment).toHaveValue("Half a comment");
  await screen.getByRole("tab", { name: "Code" }).click();
  await expect.element(screen.getByPlaceholder("Write a comment")).not.toBeVisible();
  await screen.getByRole("tab", { name: "Summary" }).click();
  await expect.element(answer).toHaveValue("Half an answer");
  await expect.element(comment).toHaveValue("Half a comment");
  expect(sentInputs()).toEqual([]);

  await screen.getByRole("button", { name: "Reply", exact: true }).last().click();
  await vi.waitFor(() =>
    expect(sentInputs()).toContainEqual(
      expect.objectContaining({ threadId: "thread-1", body: "Half an answer" }),
    ),
  );
  await expect.element(answer).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Comment", exact: true }).click();
  await vi.waitFor(() =>
    expect(sentInputs()).toContainEqual(expect.objectContaining({ body: "Half a comment" })),
  );
  await expect.element(comment).toHaveValue("");
});

it("sends an answer once, even when its field folds and opens again on the way", async () => {
  setupReview();
  const sent = Promise.withResolvers<{ _tag: string; value: undefined }>();
  await using screen = await render(inFrame(panel()));
  const toggle = screen.getByRole("button", { name: "Reply", exact: true }).first();
  await toggle.click();
  const answer = screen.getByRole("textbox", { name: "Reply" });
  await userEvent.fill(answer, "Half an answer");
  command.mockReturnValue(sent.promise);
  const answers = () => sentInputs().filter((input) => input.threadId === "thread-1");
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  await vi.waitFor(() => expect(answers()).toHaveLength(1));

  await toggle.click();
  await expect.element(answer).not.toBeInTheDocument();
  await toggle.click();
  // Still on its way: the field shows it and takes nothing more.
  await expect.element(answer).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Posting comment" })).toBeDisabled();
  answer.element().closest("form")?.requestSubmit();
  expect(answers()).toHaveLength(1);

  sent.resolve({ _tag: "Success", value: undefined });
  await expect.element(answer).not.toBeInTheDocument();
  expect(answers()).toHaveLength(1);
});

it("gives an opinion with a word, and takes a label off", async () => {
  setupReview();
  await using screen = await render(inFrame(panel()));
  await screen.getByRole("button", { name: "Remove the label boutique" }).click();
  await vi.waitFor(() =>
    expect(sentInputs()).toContainEqual(
      expect.objectContaining({ labels: ["boutique"], applied: false }),
    ),
  );
  await screen.getByRole("button", { name: "Give my opinion" }).click();
  await page.getByRole("button", { name: "Request changes" }).click();
  await userEvent.fill(page.getByRole("textbox", { name: "Review summary" }), "Check both lists");
  await page.getByRole("button", { name: "Request changes" }).last().click();
  await vi.waitFor(() =>
    expect(sentInputs()).toContainEqual(
      expect.objectContaining({ verdict: "request-changes", body: "Check both lists" }),
    ),
  );
});

it("tells the story of the pull request by day, with the changes sent together", async () => {
  setupReview();
  await using screen = await render(inFrame(panel()));
  await screen.getByRole("tab", { name: "Timeline" }).click();
  await expect.element(screen.getByText("colette sent 2 changes")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "View commit aaaaaaaaaa" }))
    .toBeVisible();
  await expect.element(screen.getByText("To settle").last()).toBeVisible();
});
