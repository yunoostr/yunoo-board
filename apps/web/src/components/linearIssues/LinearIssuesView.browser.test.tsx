import "~/index.css";
import type {
  EnvironmentId,
  LinearCustomView,
  LinearIssue,
  LinearIssueChange,
  LinearWorkspace,
} from "@yunoo/contracts";
import type { ServerFeatureStatus } from "@yunoo/client-runtime/state/runtime";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { NewDesignFrame } from "../../../test/newDesignFrame";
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
  /** Every write asked for; each lands in `copy` at once, as the server's copy shows it. */
  writes: [] as Array<{ issueIds: ReadonlyArray<string>; change: LinearIssueChange }>,
  /** What the server answers a write with: null once Linear took it. */
  writeError: null as string | null,
  /** False when the server refused the write before asking Linear. */
  writeSent: true,
  toastAdd: vi.fn(),
}));

vi.mock(import("../ui/toast"), async (importOriginal) => ({
  ...(await importOriginal()),
  toastManager: { ...(await importOriginal()).toastManager, add: fake.toastAdd },
}));

vi.mock(import("~/state/linearWorkspace"), async (importOriginal) => ({
  ...(await importOriginal()),
  useLinearWorkspaces: () => ({
    workspaces: fake.workspaces,
    status: fake.listStatus,
    environments: fake.environments,
  }),
  useLinearWorkspaceCopy: () => ({ copy: fake.copy, error: null, status: fake.copyStatus }),
  useLinearIssueWrite: () => ({
    allowed: true,
    write: (issueIds: ReadonlyArray<string>, change: LinearIssueChange) => {
      fake.writes.push({ issueIds, change });
      const copy = fake.copy;
      // A refused write leaves the copy as it was.
      if (copy !== null && fake.writeError === null) {
        fake.copy = {
          ...copy,
          issues: copy.issues.map((entry) =>
            issueIds.includes(entry.id)
              ? {
                  ...entry,
                  ...(change.stateId === undefined ? {} : { stateId: change.stateId }),
                  ...(change.priority === undefined ? {} : { priority: change.priority }),
                  ...(change.assigneeId === undefined ? {} : { assigneeId: change.assigneeId }),
                  ...(change.sortOrder === undefined ? {} : { sortOrder: change.sortOrder }),
                }
              : entry,
          ),
        };
      }
      return Promise.resolve({ error: fake.writeError, sent: fake.writeSent });
    },
  }),
  useLinearViewIssues: (target: LinearWorkspaceTarget | null, viewId: string | null) => {
    const error: string | null = null;
    if (target === null || viewId === null) return { issueIds: null, error };
    fake.viewIssuesAsked.push(viewId);
    return { issueIds: fake.viewIssueIds, error };
  },
}));

import { FrameTopRow } from "../new-design/appFrameSlots";
import { SidebarProvider } from "../ui/sidebar";
import { LinearSelectionBar } from "./LinearIssueActions";
import { LinearIssuesView } from "./LinearIssuesView";

/** Renders the view over a ready copy, with `patch` laid over the fakes. */
const renderView = (
  onSelect: (issueId: string | undefined) => void,
  patch: Partial<typeof fake> = {},
  ui = (
    <SidebarProvider>
      <LinearIssuesView selectedIssueId={undefined} onSelect={onSelect} />
    </SidebarProvider>
  ),
) => {
  localStorage.removeItem("yunoo.issues.linear");
  Object.assign(fake, {
    workspaces: [{ environmentId: MAC, organization: workspace.organization }],
    environments: 1,
    listStatus: "ready",
    copyStatus: "ready",
    copy: { workspace, issues, status: null },
    writes: [],
    writeError: null,
    writeSent: true,
    ...patch,
  });
  return render(ui);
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

it("changes the hovered issue with s, and keeps it listed until the view changes", async () => {
  await using _screen = await renderView(() => undefined);
  await page.getByText("Write the release notes").hover();
  await userEvent.keyboard("s");
  await page.getByRole("menuitemradio", { name: "Done" }).click();
  expect(fake.writes).toEqual([{ issueIds: ["iss_2"], change: { stateId: "st_done" } }]);
  // Done is out of the Active view, yet the issue stays where the pointer left it.
  await expect.poll(rows).toEqual(["Ship the login page", "Write the release notes"]);

  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await page.getByRole("button", { name: "Active", exact: true }).click();
  expect(rows()).toEqual(["Ship the login page"]);
});

it("checks issues with x and Shift+click, then changes them all from the bar", async () => {
  await using _screen = await renderView(() => undefined);
  await page.getByRole("button", { name: "All issues", exact: true }).click();
  await userEvent.keyboard("j");
  await userEvent.keyboard("x");
  await page.getByText("Try a dark theme").click({ modifiers: ["Shift"] });
  await expect.element(page.getByText("3 issues selected")).toBeInTheDocument();

  await page.getByRole("toolbar").getByRole("button", { name: "Priority" }).click();
  await page.getByRole("menuitemradio", { name: "Urgent" }).click();
  expect(fake.writes).toEqual([{ issueIds: ["iss_1", "iss_2", "iss_3"], change: { priority: 1 } }]);

  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("toolbar")).not.toBeInTheDocument();
});

it("changes only the issue open as a page, whatever is checked in the list under it", async () => {
  function Page({ issueId }: { readonly issueId?: string }) {
    const [tab, setTab] = useState<HTMLElement | null>(null);
    return (
      <NewDesignFrame>
        <FrameTopRow>
          <span ref={setTab} className="flex" />
        </FrameTopRow>
        <LinearIssuesView selectedIssueId={issueId} onSelect={() => undefined} tabSlot={tab} />
      </NewDesignFrame>
    );
  }
  await using screen = await renderView(() => undefined, {}, <Page />);
  await page.getByRole("button", { name: "All issues", exact: true }).click();
  await userEvent.keyboard("jxjx");
  await expect.element(page.getByText("2 issues selected")).toBeInViewport();

  await screen.rerender(<Page issueId="iss_3" />);
  await expect.element(page.getByText("2 issues selected")).not.toBeInViewport();
  await userEvent.keyboard("p");
  const urgent = page.getByRole("menuitemradio", { name: "Urgent" });
  await expect.element(urgent).toBeInViewport();
  await urgent.click();
  expect(fake.writes).toEqual([{ issueIds: ["iss_3"], change: { priority: 1 } }]);

  // X has no list to check in, and what was checked is still there on the way back.
  await userEvent.keyboard("x");
  await screen.rerender(<Page />);
  await expect.element(page.getByText("2 issues selected")).toBeInViewport();
});

it("opens an issue's actions on a right click, each field in its own searchable menu", async () => {
  await using _screen = await renderView(() => undefined);
  await page.getByText("Write the release notes").click({ button: "right" });
  await page.getByRole("menuitem", { name: /Assignee/ }).click();
  await page.getByRole("searchbox", { name: "Assign to…" }).fill("ad");
  await page.getByRole("menuitemradio", { name: "Ada" }).click();
  expect(fake.writes).toEqual([{ issueIds: ["iss_2"], change: { assigneeId: "usr_me" } }]);
});

it("says how many issues Linear did not change when a write fails", async () => {
  fake.toastAdd.mockClear();
  await using _screen = await renderView(() => undefined, {
    writeError: "1 of 2 issues changed; the other 1 did not. Linear refused the request.",
  });
  await page.getByText("Write the release notes").hover();
  await userEvent.keyboard("p");
  await page.getByRole("menuitemradio", { name: "Urgent" }).click();
  await expect.poll(() => fake.toastAdd.mock.calls.length).toBe(1);
  expect(fake.toastAdd).toHaveBeenCalledWith({
    type: "error",
    title: "Linear did not take every change",
    description: "1 of 2 issues changed; the other 1 did not. Linear refused the request.",
  });
});

it("holds back the actions on more issues than one write may change", async () => {
  await using _screen = await render(
    <LinearSelectionBar count={501} onAction={() => undefined} onClear={() => undefined} />,
  );
  await expect
    .element(page.getByText("Select at most 500 issues to change them together."))
    .toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Status" })).toBeDisabled();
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

/** The board's column headings, left to right, each with its count. */
const columns = () =>
  Array.from(
    page.getByRole("region", { name: "Linear board" }).element().querySelectorAll("h2"),
    (heading) => heading.textContent,
  );
const card = (title: string) =>
  page.getByTestId("linear-issue-card").filter({ hasText: title }).element();
const cell = (column: string) =>
  page.getByRole("list", { name: new RegExp(`^${column}\\s*\\d`) }).element();

/** Wide enough for every column, back as it was after the test. */
async function wideViewport() {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1400, 900);
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
}

/** All issues, as a board. */
async function showBoard() {
  await page.getByRole("button", { name: "All issues", exact: true }).click();
  await page.getByRole("button", { name: "Board", exact: true }).click();
}

/** Drags with the pointer as a hand does: a press, a few moves, a release. */
async function drag(from: Element, to: Element, at: "top" | "middle" = "middle") {
  const start = from.getBoundingClientRect();
  const end = to.getBoundingClientRect();
  const [x0, y0] = [start.x + start.width / 2, start.y + start.height / 2];
  const [x1, y1] = [end.x + end.width / 2, at === "top" ? end.y + 4 : end.y + end.height / 2];
  const pointer = (type: string, x: number, y: number, buttons: number) =>
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      isPrimary: true,
      button: 0,
      buttons,
      clientX: x,
      clientY: y,
    });
  from.dispatchEvent(pointer("pointerdown", x0, y0, 1));
  document.dispatchEvent(pointer("pointermove", x0 + 10, y0 + 10, 1));
  await vi.waitFor(() => expect(from.matches("[data-dragging]")).toBe(true));
  for (const step of [0.5, 1]) {
    document.dispatchEvent(pointer("pointermove", x0 + (x1 - x0) * step, y0 + (y1 - y0) * step, 1));
  }
  // The board knows where the pointer is before it lets go.
  await vi.waitFor(() =>
    expect(to.matches("[data-over]") || to.querySelector("[data-over]") !== null).toBe(true),
  );
  document.dispatchEvent(pointer("pointerup", x1, y1, 0));
}

it("shows a view as a board, a column per status in workflow order, empty ones too", async () => {
  await using _screen = await renderView(() => undefined);
  await using _viewport = await wideViewport();
  await showBoard();
  await expect.poll(columns).toEqual(["Backlog1", "Todo1", "In Progress1", "Done0"]);

  await page.getByRole("button", { name: "Display", exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: "Show empty groups" }).click();
  await expect.poll(columns).toEqual(["Backlog1", "Todo1", "In Progress1"]);
  await userEvent.keyboard("{Escape}");

  // The layout belongs to the view: another one stays a list.
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  expect(rows()).toEqual(["Try a dark theme"]);
  await page.getByRole("button", { name: "All issues", exact: true }).click();
  await expect.element(page.getByRole("region", { name: "Linear board" })).toBeInTheDocument();
});

it("moves a card dropped on another column, as the status menu does", async () => {
  await using _screen = await renderView(() => undefined);
  await using _viewport = await wideViewport();
  await showBoard();
  await drag(card("Try a dark theme"), cell("Todo"));
  await expect
    .poll(() => fake.writes)
    .toEqual([{ issueIds: ["iss_3"], change: { stateId: "st_todo" } }]);
  // Within its own column, ordered by priority: nothing to write.
  await drag(card("Try a dark theme"), cell("Backlog"));
  expect(fake.writes).toHaveLength(1);
});

it("moves the checked cards together, and says why when the write fails", async () => {
  fake.toastAdd.mockClear();
  await using _screen = await renderView(() => undefined, {
    writeError: "Linear refused the request.",
  });
  await using _viewport = await wideViewport();
  await showBoard();
  await page.getByText("Write the release notes").hover();
  await userEvent.keyboard("x");
  await page.getByText("Try a dark theme").hover();
  await userEvent.keyboard("x");
  await drag(card("Try a dark theme"), cell("In Progress"));
  await expect
    .poll(() => fake.writes)
    .toEqual([{ issueIds: ["iss_3", "iss_2"], change: { stateId: "st_doing" } }]);
  await expect.poll(() => fake.toastAdd.mock.calls.length).toBe(1);
  expect(fake.toastAdd).toHaveBeenCalledWith({
    type: "error",
    title: "Linear did not take every change",
    description: "Linear refused the request.",
  });

  // Refused by the server before Linear heard of it.
  fake.writeSent = false;
  await drag(card("Try a dark theme"), cell("In Progress"));
  await expect.poll(() => fake.toastAdd.mock.calls.length).toBe(2);
  expect(fake.toastAdd).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: "The change was not sent to Linear" }),
  );
});

it("puts a card between two others only when the order is manual", async () => {
  await using _screen = await renderView(() => undefined, {
    copy: {
      workspace,
      issues: [...issues, issue(4, "Plan the launch", { stateId: "st_todo", sortOrder: 10 })],
      status: null,
    },
  });
  await using _viewport = await wideViewport();
  await showBoard();
  await drag(card("Plan the launch"), card("Write the release notes"), "top");
  expect(fake.writes).toEqual([]);

  await page.getByRole("button", { name: "Display", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Manual" }).click();
  await userEvent.keyboard("{Escape}");
  await drag(card("Plan the launch"), card("Write the release notes"), "top");
  await expect.poll(() => fake.writes).toEqual([{ issueIds: ["iss_4"], change: { sortOrder: 1 } }]);
});

it("lays out a saved board view's sub-grouping as rows, and drops into a row", async () => {
  await using _screen = await renderView(() => undefined, {
    copy: {
      workspace: {
        ...workspace,
        views: [
          savedView({
            id: "view_board",
            name: "Board view",
            values: {
              ...noGrouping,
              layout: "board",
              issueGrouping: "priority",
              issueSubGrouping: "assignee",
            },
          }),
        ],
      },
      issues,
      status: null,
    },
  });
  await using _viewport = await wideViewport();
  await page.getByTestId("linear-views-menu").click();
  await page.getByRole("menuitem", { name: "Board view" }).click();
  await expect.poll(columns).toEqual(["Urgent0", "High1", "Medium0", "Low1", "No priority1"]);
  const lanes = page
    .getByRole("region", { name: "Linear board" })
    .getByRole("heading", { level: 3 });
  expect(lanes.elements().map((lane) => lane.textContent)).toEqual(["Ada1", "No assignee2"]);

  const urgentOfAda = page
    .getByRole("region", { name: /^Ada/ })
    .getByRole("list", { name: /^Urgent/ })
    .element();
  await drag(card("Write the release notes"), urgentOfAda);
  await expect
    .poll(() => fake.writes)
    .toEqual([{ issueIds: ["iss_2"], change: { priority: 1, assigneeId: "usr_me" } }]);
});

it("moves between cards and columns with the arrow keys, and opens with Enter", async () => {
  const onSelect = vi.fn();
  await using _screen = await renderView(onSelect);
  await using _viewport = await wideViewport();
  await showBoard();
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{ArrowDown}");
  expect(document.activeElement?.textContent).toBe("Try a dark theme");
  await userEvent.keyboard("{ArrowRight}{ArrowRight}");
  expect(document.activeElement?.textContent).toBe("Ship the login page");
  await userEvent.keyboard("{ArrowLeft}");
  await userEvent.keyboard("{Enter}");
  expect(onSelect).toHaveBeenLastCalledWith("iss_2");
});
