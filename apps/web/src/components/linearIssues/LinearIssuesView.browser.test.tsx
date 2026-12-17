import type {
  EnvironmentId,
  LinearCustomView,
  LinearIssue,
  LinearWorkspace,
} from "@yunoo/contracts";
import type { ServerFeatureStatus } from "@yunoo/client-runtime/state/runtime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { LinearWorkspaceEntry, LinearWorkspaceTarget } from "~/state/linearWorkspace";

const MAC = "mac" as EnvironmentId;
const at = "2026-12-10T00:00:00.000Z";

const state = (id: string, name: string, type: string) => ({
  id,
  teamId: "team_eng",
  name,
  type,
  color: "#888888",
  position: 0,
});

const workspace: LinearWorkspace = {
  organization: { id: "org", name: "Acme", urlKey: "acme" },
  viewerId: "usr_me",
  teams: [
    {
      id: "team_eng",
      key: "ENG",
      name: "Engineering",
      icon: null,
      color: null,
      cyclesEnabled: false,
      triageEnabled: false,
    },
  ],
  states: [
    state("st_backlog", "Backlog", "backlog"),
    state("st_todo", "Todo", "unstarted"),
    state("st_doing", "In Progress", "started"),
    state("st_done", "Done", "completed"),
  ],
  labels: [],
  users: [{ id: "usr_me", name: "Ada", displayName: "ada", avatarUrl: null, active: true }],
  projectStatuses: [],
  projects: [],
  milestones: [],
  cycles: [],
  views: [],
  favorites: [],
  viewPreferences: [],
};

const issue = (number: number, title: string, patch: Partial<LinearIssue>): LinearIssue => ({
  id: `iss_${number}`,
  identifier: `ENG-${number}`,
  number,
  title,
  url: `https://linear.app/acme/issue/ENG-${number}`,
  teamId: "team_eng",
  stateId: "st_todo",
  priority: 0,
  assigneeId: null,
  creatorId: null,
  labelIds: [],
  projectId: null,
  projectMilestoneId: null,
  cycleId: null,
  parentId: null,
  estimate: null,
  dueDate: null,
  sortOrder: number,
  prioritySortOrder: number,
  createdAt: at,
  updatedAt: at,
  startedAt: null,
  completedAt: null,
  canceledAt: null,
  subscribed: false,
  ...patch,
});

const issues = [
  issue(1, "Ship the login page", { stateId: "st_doing", priority: 2, assigneeId: "usr_me" }),
  issue(2, "Write the release notes", { stateId: "st_todo", priority: 4 }),
  issue(3, "Try a dark theme", { stateId: "st_backlog" }),
];

const fake = vi.hoisted(() => ({
  workspaces: [] as ReadonlyArray<LinearWorkspaceEntry>,
  environments: 1,
  listStatus: "ready" as ServerFeatureStatus,
  copyStatus: "ready" as ServerFeatureStatus,
  copy: null as {
    workspace: LinearWorkspace;
    issues: ReadonlyArray<LinearIssue>;
    status: null;
  } | null,
  /** What Linear lists for a view the client cannot filter, and which views it was asked for. */
  viewIssueIds: null as ReadonlyArray<string> | null,
  viewIssuesAsked: [] as Array<string>,
}));

vi.mock(import("~/state/linearWorkspace"), async (importOriginal) => ({
  ...(await importOriginal()),
  useLinearWorkspaces: () => ({
    workspaces: fake.workspaces,
    status: fake.listStatus,
    environments: fake.environments,
  }),
  useLinearWorkspaceCopy: () => ({ copy: fake.copy, error: null, status: fake.copyStatus }),
  useLinearViewIssues: (target: LinearWorkspaceTarget | null, viewId: string | null) => {
    const error: string | null = null;
    if (target === null || viewId === null) return { issueIds: null, error };
    fake.viewIssuesAsked.push(viewId);
    return { issueIds: fake.viewIssueIds, error };
  },
}));

import { SidebarProvider } from "../ui/sidebar";
import { LinearIssuesView } from "./LinearIssuesView";

/** Renders the view over a ready copy, with `patch` laid over the fakes. */
const renderView = (
  onSelect: (issueId: string | undefined) => void,
  patch: Partial<typeof fake> = {},
) => {
  localStorage.removeItem("yunoo.issues.linear");
  Object.assign(fake, {
    workspaces: [{ environmentId: MAC, organization: workspace.organization }],
    environments: 1,
    listStatus: "ready",
    copyStatus: "ready",
    copy: { workspace, issues, status: null },
    ...patch,
  });
  return render(
    <SidebarProvider>
      <LinearIssuesView selectedIssueId={undefined} onSelect={onSelect} />
    </SidebarProvider>,
  );
};

const rows = () =>
  page
    .getByTestId("linear-issue-row")
    .elements()
    .map((row) => row.querySelector("button")?.textContent);

it("shows Linear's views from the copy, filtered on the client", async () => {
  const onSelect = vi.fn();
  await using _screen = await renderView(onSelect);
  // Active by default: started and unstarted, grouped by status, started first.
  await expect.element(page.getByRole("heading", { name: /In Progress/ })).toBeInTheDocument();
  expect(rows()).toEqual(["Ship the login page", "Write the release notes"]);

  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  expect(rows()).toEqual(["Try a dark theme"]);

  await page.getByRole("button", { name: "My issues", exact: true }).click();
  expect(rows()).toEqual(["Ship the login page"]);

  await page.getByRole("button", { name: "All issues", exact: true }).click();
  expect(rows()).toHaveLength(3);

  await page.getByRole("searchbox").fill("release");
  await expect.poll(rows).toEqual(["Write the release notes"]);
});

it("moves through the list with j and k, opens with Enter and searches with /", async () => {
  const onSelect = vi.fn();
  await using _screen = await renderView(onSelect);
  await expect.element(page.getByText("Ship the login page")).toBeInTheDocument();
  await userEvent.keyboard("jj");
  await userEvent.keyboard("{Enter}");
  expect(onSelect).toHaveBeenLastCalledWith("iss_2");
  await userEvent.keyboard("/");
  expect(document.activeElement?.getAttribute("role")).toBe("searchbox");
});

it("leaves Enter to a button outside the list while an issue is focused", async () => {
  const onSelect = vi.fn();
  await using _screen = await renderView(onSelect);
  await expect.element(page.getByText("Ship the login page")).toBeInTheDocument();
  await userEvent.keyboard("j");
  page.getByRole("button", { name: "Display", exact: true }).element().focus();
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("menuitemradio", { name: "No grouping" }))
    .toBeInTheDocument();
  expect(onSelect).not.toHaveBeenCalled();
});

it("asks to update a server that cannot read a Linear workspace", async () => {
  await using _screen = await renderView(() => undefined, {
    listStatus: "unsupported",
    workspaces: [],
  });
  await expect
    .element(page.getByText("Update this environment's Yunoo server to browse a Linear workspace."))
    .toBeInTheDocument();
});

it("says no environment is connected rather than loading forever", async () => {
  await using _screen = await renderView(() => undefined, {
    listStatus: "loading",
    workspaces: [],
    environments: 0,
  });
  await expect.element(page.getByText("No environment connected")).toBeInTheDocument();
});

it("points to Settings when no Linear workspace is connected", async () => {
  await using _screen = await renderView(() => undefined, { workspaces: [] });
  await expect.element(page.getByText("No Linear workspace connected")).toBeInTheDocument();
});

const savedView = (patch: Partial<LinearCustomView>): LinearCustomView => ({
  id: "view",
  name: "View",
  description: null,
  icon: null,
  color: null,
  modelName: "Issue",
  shared: true,
  teamId: null,
  ownerId: "usr_me",
  filterData: {},
  projectFilterData: null,
  values: null,
  userPreferences: null,
  organizationPreferences: null,
  updatedAt: at,
  ...patch,
});
const noGrouping = {
  layout: "list",
  issueGrouping: "noGrouping",
  issueSubGrouping: null,
  viewOrdering: "title",
  viewOrderingDirection: null,
  showCompletedIssues: "all",
  showSubIssues: true,
  showEmptyGroups: null,
  showTriageIssues: null,
};
const withViews: LinearWorkspace = {
  ...workspace,
  views: [
    savedView({
      id: "v_low",
      name: "Low or high",
      filterData: { or: [{ priority: { eq: 4 } }, { priority: { eq: 2 } }] },
      values: noGrouping,
    }),
    savedView({
      id: "v_mine",
      name: "Mine",
      shared: false,
      teamId: "team_eng",
      filterData: { assignee: { isMe: { eq: true } } },
    }),
    savedView({
      id: "v_text",
      name: "Searched",
      filterData: { searchableContent: { contains: "x" } },
    }),
    savedView({ id: "v_roadmap", name: "Roadmap", modelName: "Project", filterData: null }),
  ],
  favorites: [
    {
      id: "fav_low",
      type: "customView",
      sortOrder: 0,
      parentId: null,
      folderName: null,
      customViewId: "v_low",
      projectId: null,
      cycleId: null,
      predefinedViewType: null,
      predefinedViewTeamId: null,
    },
  ],
};

const openViews = async () => {
  await page.getByTestId("linear-views-menu").click();
};

it("opens a saved Linear view with its filter and display, then hides and shows it", async () => {
  await using _screen = await renderView(() => undefined, {
    copy: { workspace: withViews, issues, status: null },
  });
  await expect.element(page.getByText("Ship the login page")).toBeInTheDocument();

  await openViews();
  // Favorites, the team's views, shared views, and project views listed but not opened.
  await expect.element(page.getByRole("group", { name: "Favorites" })).toBeInTheDocument();
  await expect.element(page.getByRole("group", { name: "Engineering" })).toBeInTheDocument();
  await expect.element(page.getByRole("group", { name: "Shared views" })).toBeInTheDocument();
  await expect
    .element(page.getByRole("menuitem", { name: /Roadmap/ }))
    .toHaveAttribute("aria-disabled", "true");
  await page
    .getByRole("group", { name: "Favorites" })
    .getByRole("menuitem", { name: /Low or high/ })
    .click();

  // Its or of priorities, by title, without groups.
  await expect.poll(rows).toEqual(["Ship the login page", "Write the release notes"]);
  expect(page.getByRole("heading").elements()).toHaveLength(0);
  expect(page.getByRole("list", { name: "Linear issues" }).elements()).toHaveLength(1);
  expect(page.getByRole("listitem").elements()).toHaveLength(2);

  await page.getByRole("button", { name: "Hide view" }).click();
  // Back on the built-in view, grouped again.
  await expect.element(page.getByRole("heading", { name: /In Progress/ })).toBeInTheDocument();
  await openViews();
  await page.getByRole("menuitem", { name: "Hidden views (1)" }).click();
  await page.getByRole("menuitem", { name: "Low or high" }).click();
  expect(JSON.parse(localStorage.getItem("yunoo.issues.linear") ?? "{}").hiddenViews).toEqual([]);
});

it("keeps a team view to its team and lists what Linear lists for a filter it cannot run", async () => {
  await using _screen = await renderView(() => undefined, {
    copy: { workspace: withViews, issues, status: null },
    viewIssueIds: ["iss_3"],
    viewIssuesAsked: [],
  });
  await expect.element(page.getByText("Ship the login page")).toBeInTheDocument();
  await openViews();
  await page.getByRole("menuitem", { name: /Mine/ }).click();
  await expect.poll(rows).toEqual(["Ship the login page"]);
  expect(fake.viewIssuesAsked).toEqual([]);

  await openViews();
  await page.getByRole("menuitem", { name: /Searched/ }).click();
  await expect.poll(rows).toEqual(["Try a dark theme"]);
  expect(fake.viewIssuesAsked).toContain("v_text");
});
