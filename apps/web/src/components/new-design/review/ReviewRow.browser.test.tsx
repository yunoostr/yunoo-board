import {
  EnvironmentId,
  ProjectId,
  type PullRequestDetailView,
  type PullRequestStack,
  SourceControlProviderKind,
} from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";

const { command, shown } = vi.hoisted(() => ({
  command: vi.fn(),
  shown: {
    detail: null as PullRequestDetailView | null,
    stack: null as PullRequestStack | null,
  },
}));

vi.mock(import("~/hooks/useHandleNewThread"), () => ({
  useNewThreadHandler: (() => vi.fn()) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
}));
vi.mock(import("../../pullRequest/usePullRequestDetail"), async (original) => ({
  ...(await original()),
  usePullRequestDetail: (() => ({
    canWriteSourceControl: true,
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
    data: shown.stack,
    isFresh: true,
    isPending: false,
    error: null,
    notice: null,
    refresh: vi.fn(),
  })) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => command) as never,
}));

import { PullRequestDetailPanel } from "../../pullRequest/PullRequestDetailPanel";
import { SidebarProvider } from "../../ui/sidebar";
import { AppFrameContext } from "../appFrameSlots";

const actions = ["merge", "close", "enable-auto-merge"] as const;
const detail: PullRequestDetailView = {
  provider: SourceControlProviderKind.make("github"),
  projectId: ProjectId.make("project"),
  projectTitle: "Project",
  workspaceRoot: "/workspace",
  repository: "owner/repo",
  number: 31,
  title: "Change the price of the sessions",
  body: "",
  url: "https://github.com/owner/repo/pull/31",
  author: { login: "author", name: null, avatarUrl: null },
  viewer: "reader",
  state: "open",
  isDraft: false,
  mergeability: "mergeable",
  autoMergeEnabled: false,
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  headBranch: "feature",
  headSha: "shown-head",
  baseBranch: "main",
  createdAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:00:00Z",
  mergedAt: null,
  closedAt: null,
  reviewers: [],
  labels: [],
  checks: [{ name: "Tests", status: "failure", description: null, url: null }],
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  reviewThreads: [],
  commits: [],
  mergeCapabilities: { merge: false, squash: true, rebase: false },
  capabilities: {
    diff: true,
    comment: true,
    search: true,
    stacks: true,
    actions: [...actions],
    mergeMethods: ["squash"],
    review: { inlineComment: false, reply: false, resolve: false, verdicts: ["approve"] },
    reviewers: { request: false, listCandidates: false },
    edit: { changeRequest: true, comment: false },
  },
  viewerPermissions: {
    actions: [...actions],
    comment: true,
    resolve: false,
    verdicts: ["approve"],
    requestReviewers: false,
  },
};
const stack: PullRequestStack = {
  id: "stack",
  number: 7,
  url: "https://github.com/owner/repo/pull/30",
  base: "main",
  layers: [30, 31].map((number) => ({
    number,
    headBranch: `layer-${number}`,
    headSha: `head-${number}`,
    state: "open" as const,
  })),
};

const FRAME = {
  topRow: null,
  tools: null,
  coverRow: null,
  page: null,
  list: null,
  setListTitle: () => undefined,
};

async function open({ locale = "en", stacked = false, checks = detail.checks } = {}) {
  shown.detail = { ...detail, checks };
  shown.stack = stacked ? stack : null;
  await page.viewport(1500, 800);
  command.mockReset();
  command.mockResolvedValue({ _tag: "Success", value: undefined });
  const ui = (onBack?: () => void) => (
    <AppFrameContext value={FRAME}>
      <SidebarProvider>
        <div data-testid="panel" style={{ width: 1400, height: 700 }}>
          <PullRequestDetailPanel
            environmentId={EnvironmentId.make("environment")}
            reference={detail}
            context="page"
            shortcutsEnabled={false}
            getShortcutContext={() => ({
              terminalFocus: false,
              terminalOpen: false,
              previewFocus: false,
              previewOpen: false,
              isWeb: true,
              isDesktop: false,
            })}
            onClose={() => undefined}
            {...(onBack ? { onBack } : {})}
          />
        </div>
      </SidebarProvider>
    </AppFrameContext>
  );
  const screen = await render(ui(), { locale });
  const panel = screen.getByTestId("panel").element() as HTMLElement;
  const row = panel.querySelector("[data-slot=nd-tab-row]")!.parentElement!
    .parentElement as HTMLElement;
  /** The buttons at the end of the row: the merge, the menu and the one that closes the panel. */
  const buttons = () =>
    [...row.querySelectorAll("button")].filter((button) =>
      button.checkVisibility({ visibilityProperty: true }),
    );
  return {
    screen,
    row,
    resize: async (width: number) => {
      panel.style.width = `${width}px`;
      await vi.waitFor(() => {
        expect(row.clientWidth).toBe(width);
        expect(row.lastElementChild!.getBoundingClientRect().right).toBeLessThanOrEqual(
          row.getBoundingClientRect().right - 5,
        );
      });
    },
    buttons,
    panel,
    showBack: () => screen.rerender(ui(() => undefined)),
    [Symbol.asyncDispose]: () => screen[Symbol.asyncDispose](),
  };
}

/** The whole button is in the row, its words too, and nothing covers it. */
function expectWhole(button: HTMLElement, row: HTMLElement) {
  const box = button.getBoundingClientRect();
  const around = row.getBoundingClientRect();
  expect(box.width).toBeGreaterThanOrEqual(20);
  expect(box.left).toBeGreaterThanOrEqual(around.left);
  expect(box.right).toBeLessThanOrEqual(around.right - 5);
  expect(button.scrollWidth).toBeLessThanOrEqual(button.offsetWidth);
  for (const x of [box.left + 3, box.right - 3]) {
    expect(button.contains(document.elementFromPoint(x, box.top + box.height / 2))).toBe(true);
  }
}

const WIDTHS = [1400, 900, 719, 640, 560, 480, 420, 380, 352];

it.each(
  ["en", "fr", "de", "ru"].flatMap((locale) =>
    [false, true].map((stacked) => ({ locale, stacked })),
  ),
)("keeps the merge and the menu whole at any width ($locale, stack: $stacked)", async (options) => {
  await using view = await open(options);
  for (const width of WIDTHS) {
    await view.resize(width);
    const [merge, menu, close] = view.buttons().slice(-3);
    for (const button of [merge!, menu!, close!]) expectWhole(button, view.row);
    expect(menu!.getAttribute("aria-haspopup")).toBe("menu");
    // Its whole name stays, whatever the button has room for.
    expect(merge!.getAttribute("aria-label")).toMatch(/\(.+\)$/);
    expect(view.row.querySelectorAll("[role=tab]").length).toBeGreaterThan(1);
  }
});

it("shortens the merge first, then moves the rest into the menu, and takes it all back", async () => {
  await using view = await open({ stacked: true });
  const merge = view.screen.getByRole("button", { name: "Auto-merge (squash and merge)" });
  const opinion = view.screen.getByRole("button", { name: "Give my opinion" });
  const menu = view.screen.getByRole("button", { name: "More pull request actions" });
  await view.resize(1400);
  await expect.element(merge.getByText("Auto-merge (squash and merge)")).toBeVisible();

  await view.resize(620);
  await expect.element(merge.getByText("Auto-merge", { exact: true })).toBeVisible();
  await expect.element(merge.getByText("Auto-merge (squash and merge)")).not.toBeVisible();
  await expect.element(opinion).toBeVisible();

  await view.resize(352);
  expect(opinion.query()?.checkVisibility({ visibilityProperty: true }) ?? false).toBe(false);
  await menu.click();
  await expect.element(page.getByRole("menuitem", { name: "1 failed" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "See the stack" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Give my opinion" }).click();
  const form = page.getByRole("button", { name: "Cancel" });
  await expect.element(form).toBeVisible();
  await form.click();

  await view.resize(1400);
  await expect.element(opinion).toBeVisible();
  await menu.click();
  await expect.element(page.getByRole("menuitem", { name: "See the stack" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: "Give my opinion" }).query()).toBeNull();
});

it("opens the stack under the menu when the row has no room for it", async () => {
  await using view = await open({ stacked: true });
  await view.resize(352);
  const menu = view.screen.getByRole("button", { name: "More pull request actions" });
  await menu.click();
  await page.getByRole("menuitem", { name: "See the stack" }).click();
  const popup = page.getByRole("menu").filter({ hasText: "#30" });
  await expect.element(popup).toBeVisible();
  const under = menu.element().getBoundingClientRect();
  const opened = popup.element().getBoundingClientRect();
  expect(opened.top).toBeGreaterThanOrEqual(under.top);
  expect(opened.top).toBeLessThan(under.bottom + 24);
  expect(opened.left).toBeLessThan(under.right);
  expect(opened.right).toBeGreaterThan(under.left);
});

const passing = [{ name: "Tests", status: "success" as const, description: null, url: null }];

it.each(
  ["en", "fr", "de", "ru"].flatMap((locale) => [
    { locale, action: "enable-auto-merge", checks: detail.checks },
    { locale, action: "merge", checks: passing },
  ]),
)("takes both clicks at the same place ($locale, $action)", async ({ locale, action, checks }) => {
  for (const width of [1400, 719, 586, 420, 352]) {
    await using view = await open({ locale, checks, stacked: true });
    await view.resize(width);
    const merge = view.buttons().at(-3)!;
    const box = merge.getBoundingClientRect();
    const around = view.panel.getBoundingClientRect();
    const place = {
      position: { x: box.left + 10 - around.left, y: box.top + box.height / 2 - around.top },
    };
    const sent = () =>
      command.mock.calls.flatMap(([call]) => (call?.input?.action ? [call.input.action] : []));
    const resting = merge.getAttribute("aria-label");
    await view.screen.getByTestId("panel").click(place);
    await vi.waitFor(() => expect(merge.getAttribute("aria-label")).not.toBe(resting));
    expect(sent()).toEqual([]);
    expectWhole(merge, view.row);
    await view.screen.getByTestId("panel").click(place);
    await vi.waitFor(() => expect(sent()).toEqual([action]));
  }
});

it("measures again when the way back comes into a row that was just wide enough", async () => {
  await using view = await open({ stacked: true });
  await view.resize(1400);
  const [tabs, end] = view.row.children;
  const free = end!.getBoundingClientRect().left - tabs!.getBoundingClientRect().right;
  const merge = view.screen.getByRole("button", { name: "Auto-merge (squash and merge)" });
  // From narrow, so that the long text comes back only once the last width is measured: a measure
  // still to come would hide a missing one.
  await view.resize(480);
  await expect.element(merge.getByText("Auto-merge (squash and merge)")).not.toBeVisible();
  await view.resize(Math.ceil(1400 - free) + 6);
  await expect.element(merge.getByText("Auto-merge (squash and merge)")).toBeVisible();

  await view.showBack();
  await expect
    .element(view.screen.getByRole("button", { name: "Back to pull requests" }))
    .toBeVisible();
  await expect.element(merge.getByText("Auto-merge", { exact: true })).toBeVisible();
  for (const button of view.buttons().slice(-3)) expectWhole(button, view.row);
});
