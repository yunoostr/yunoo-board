import { type EnvironmentId, PullRequestOperationError } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";

const state = vi.hoisted(() => ({
  runAction: vi.fn(),
  detail: {} as Record<string, never>,
}));
vi.mock(import("~/state/use-atom-command"), () => ({
  useAtomCommand: (() => state.runAction) as never,
}));
vi.mock(import("../../pullRequest/usePullRequestDetail"), async (original) => ({
  ...(await original()),
  usePullRequestDetail: (() => ({
    detail: state.detail,
    detailQuery: { refresh: () => {} },
  })) as never,
}));
vi.mock(import("../../pullRequest/usePullRequestActions"), async (original) => ({
  ...(await original()),
  usePullRequestDefaultMergeMethodResolver: (() => () => "squash") as never,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useQuietThreadVisibleTurnItems: (() => []) as never,
  useAssistantMessageText: (() => "") as never,
}));

import { PullRequestRequest } from "./PullRequestRequest";

const item = (headSha: string) =>
  ({
    id: "i1",
    threadId: "t1",
    botId: "arthur",
    projectId: "p1",
    title: "Add rate limiting",
    summary: "",
    createdAt: "2026-01-01T10:00:00.000Z",
    readAt: null,
    doneAt: null,
    kind: "pr-ready",
    pullRequest: {
      url: "https://example.com/acme/app/pull/42",
      host: "example.com",
      repository: "acme/app",
      number: 42,
      title: "Add rate limiting to the API",
      headBranch: "feat/rate-limit",
      baseBranch: "main",
      reviewDecision: "approved",
      additions: 120,
      deletions: 18,
      changedFiles: 4,
      headSha,
    },
  }) as never;
const env = "env" as EnvironmentId;
const panel = (headSha: string) => (
  <PullRequestRequest
    item={item(headSha)}
    environmentId={env}
    botName={null}
    canAccept
    ending={null}
  />
);
const detail = (overrides: Record<string, unknown> = {}) =>
  ({
    state: "open",
    isDraft: false,
    mergeability: "mergeable",
    provider: "github",
    baseBranch: "main",
    headSha: "live-head",
    reviewThreads: [],
    overviewThreads: [],
    // One check failing: the panel must not read it.
    checks: [{ name: "unit", status: "failure", conclusion: "failure" }],
    capabilities: { actions: ["merge"], mergeMethods: ["squash"] },
    mergeCapabilities: { squash: true },
    viewerPermissions: { actions: ["merge"] },
    ...overrides,
  }) as never;

/** Past the moment a request takes no answer, so a press meant for the last one is not taken. */
const clock = { now: 1_000 };
vi.spyOn(performance, "now").mockImplementation(() => clock.now);
const settle = () => void (clock.now += 550);

const changedText = "This pull request changed. It comes back here once it is ready again.";

function setup() {
  state.runAction.mockReset();
  state.detail = detail();
}

async function mergeFromDialog(screen: Awaited<ReturnType<typeof render>>) {
  settle();
  await userEvent.click(screen.getByRole("button", { name: "Merge" }));
  settle();
  await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Merge" }));
}

it("enables Merge without reading the checks and pins the merge to the listed head", async () => {
  setup();
  state.runAction.mockResolvedValue({ _tag: "Success", value: undefined });
  await using screen = await render(panel("listed-head"));
  await expect.element(screen.getByRole("button", { name: "Merge" })).toBeEnabled();
  expect(screen.container.textContent).not.toMatch(/passing|failing/);
  await mergeFromDialog(screen);
  expect(state.runAction.mock.calls[0]?.[0].input.expectedHeadSha).toBe("listed-head");
});

it("shows the alert and disables Merge after a moved head, until the listed head changes", async () => {
  setup();
  state.runAction.mockResolvedValue({
    _tag: "Failure",
    cause: Cause.fail(
      new PullRequestOperationError({
        operation: "runAction",
        detail: "The head is now unknown, not a1.",
        reason: "head-moved",
      }),
    ),
  });
  await using screen = await render(panel("a1"));
  await mergeFromDialog(screen);
  await expect.element(screen.getByText(changedText)).toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Merge" })).toBeDisabled();
  await screen.rerender(panel("b2"));
  expect(screen.container.textContent).not.toContain(changedText);
  await expect.element(screen.getByRole("button", { name: "Merge" })).toBeEnabled();
});

it("keeps Merge off for a draft or a closed pull request", async () => {
  setup();
  state.detail = detail({ isDraft: true });
  await using draft = await render(panel("a1"));
  await expect.element(draft.getByRole("button", { name: "Merge" })).toBeDisabled();
  state.detail = detail({ state: "closed" });
  await draft.rerender(panel("a1"));
  await expect.element(draft.getByRole("button", { name: "Merge" })).toBeDisabled();
  state.detail = detail({ state: "merged" });
  await draft.rerender(panel("a1"));
  await expect.element(draft.getByRole("button", { name: "Merge" })).toBeDisabled();
});
