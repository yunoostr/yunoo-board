import type { LinearCustomView, LinearIssue, LinearWorkspace } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { filterLinearIssues, linearDateValue } from "./linearIssues.ts";
import {
  linearViewDisplay,
  linearViewFilter,
  linearViewSections,
  translateLinearFilter,
} from "./linearViews.ts";

/** A made-up workspace: two teams, their statuses, labels, people, a project and a cycle. */
const NOW = Date.parse("2026-06-15T12:00:00.000Z");
const daysAgo = (days: number) => DateTime.formatIso(DateTime.makeUnsafe(NOW - days * 86_400_000));

const state = (id: string, teamId: string, name: string, type: string) => ({
  id,
  teamId,
  name,
  type,
  color: "#888888",
  position: 0,
});
const label = (id: string, name: string, parentId: string | null = null, isGroup = false) => ({
  id,
  name,
  color: "#888888",
  teamId: null,
  parentId,
  isGroup,
});

const workspace: LinearWorkspace = {
  organization: { id: "org", name: "Acme", urlKey: "acme" },
  viewerId: "usr_me",
  teams: [
    {
      id: "eng",
      key: "ENG",
      name: "Engineering",
      icon: null,
      color: null,
      cyclesEnabled: true,
      triageEnabled: false,
    },
    {
      id: "ops",
      key: "OPS",
      name: "Operations",
      icon: null,
      color: null,
      cyclesEnabled: false,
      triageEnabled: false,
    },
  ],
  states: [
    state("eng_todo", "eng", "Todo", "unstarted"),
    state("eng_doing", "eng", "In Progress", "started"),
    state("eng_done", "eng", "Done", "completed"),
    state("ops_todo", "ops", "Todo", "unstarted"),
  ],
  labels: [
    label("lbl_area", "Area", null, true),
    label("lbl_api", "API", "lbl_area"),
    label("lbl_bug", "Bug"),
  ],
  users: [
    { id: "usr_me", name: "Me", displayName: "me", avatarUrl: null, active: true },
    { id: "usr_bo", name: "Bo", displayName: "bo", avatarUrl: null, active: false },
  ],
  projectStatuses: [
    { id: "ps_started", name: "In Progress", type: "started", color: "#00f", position: 0 },
    { id: "ps_done", name: "Done", type: "completed", color: "#0f0", position: 1 },
  ],
  projects: [
    {
      id: "prj_api",
      name: "Public API",
      icon: null,
      color: "#000",
      url: "https://linear.app/acme/project/public-api",
      statusId: "ps_started",
      priority: 2,
      leadId: null,
      teamIds: ["eng"],
      startDate: null,
      targetDate: null,
      progress: 0,
      sortOrder: 0,
    },
  ],
  milestones: [
    {
      id: "ms_beta",
      projectId: "prj_api",
      name: "Beta",
      targetDate: null,
      progress: 0,
      sortOrder: 0,
    },
  ],
  cycles: [
    {
      id: "cyc_7",
      teamId: "eng",
      number: 7,
      name: null,
      startsAt: daysAgo(3),
      endsAt: daysAgo(-11),
      completedAt: null,
    },
  ],
  views: [],
  favorites: [],
  viewPreferences: [],
};

let next = 0;
const issue = (patch: Partial<LinearIssue>): LinearIssue => {
  next += 1;
  return {
    id: `iss_${next}`,
    identifier: `ENG-${next}`,
    number: next,
    title: `Synthetic issue ${next}`,
    url: `https://linear.app/acme/issue/ENG-${next}`,
    teamId: "eng",
    stateId: "eng_todo",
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
    sortOrder: next,
    prioritySortOrder: next,
    createdAt: daysAgo(30),
    updatedAt: daysAgo(30),
    startedAt: null,
    completedAt: null,
    canceledAt: null,
    subscribed: false,
    ...patch,
  };
};

const mine = issue({ assigneeId: "usr_me", creatorId: "usr_bo", priority: 1, estimate: 3 });
const bos = issue({ assigneeId: "usr_bo", creatorId: "usr_me", stateId: "eng_doing" });
const nobodys = issue({ stateId: "eng_done", labelIds: ["lbl_bug"], completedAt: daysAgo(1) });
const api = issue({
  labelIds: ["lbl_api", "lbl_bug"],
  projectId: "prj_api",
  projectMilestoneId: "ms_beta",
  cycleId: "cyc_7",
  createdAt: daysAgo(2),
  dueDate: "2026-06-20",
  title: "Rate limit the Public API",
});
const ops = issue({ teamId: "ops", stateId: "ops_todo", priority: 4, subscribed: true });
const child = issue({ parentId: mine.id, priority: 3 });
const all = [mine, bos, nobodys, api, ops, child];

const keep = (filterData: LinearCustomView["filterData"]) => {
  const node = translateLinearFilter(filterData, workspace);
  if (node === null) throw new Error(`no translation for ${JSON.stringify(filterData)}`);
  return filterLinearIssues(all, workspace, { conditions: [node], text: "", completed: "all" }, NOW)
    .map((entry) => entry.id)
    .toSorted();
};
const idsOf = (...issues: ReadonlyArray<LinearIssue>) => issues.map((entry) => entry.id).toSorted();

describe("translateLinearFilter", () => {
  it("keeps every issue without a filter", () => {
    expect(keep(null)).toEqual(idsOf(...all));
    expect(keep({})).toEqual(idsOf(...all));
  });

  it("reads a status by id, name or type, and the team it belongs to", () => {
    expect(keep({ state: { id: { eq: "eng_doing" } } })).toEqual(idsOf(bos));
    expect(keep({ state: { name: { in: ["Todo"] } } })).toEqual(idsOf(mine, api, ops, child));
    expect(keep({ state: { type: { nin: ["unstarted", "completed"] } } })).toEqual(idsOf(bos));
    expect(
      keep({ state: { name: { eqIgnoreCase: "todo" }, team: { key: { eq: "OPS" } } } }),
    ).toEqual(idsOf(ops));
  });

  it("reads an assignee or creator by id, as me, or as none, in nested or", () => {
    expect(keep({ assignee: { isMe: { eq: true } } })).toEqual(idsOf(mine));
    // An issue without an assignee is not "someone other than me", as Linear compares.
    expect(keep({ assignee: { isMe: { eq: false } } })).toEqual(idsOf(bos));
    expect(keep({ assignee: { or: [{ id: { in: ["usr_bo"] } }, { null: true }] } })).toEqual(
      idsOf(bos, nobodys, api, ops, child),
    );
    // By id, "other than" keeps issues without an assignee, as Linear does.
    expect(keep({ assignee: { id: { neq: "usr_me" } } })).toEqual(
      idsOf(bos, nobodys, api, ops, child),
    );
    expect(keep({ assignee: { id: { nin: ["usr_me", "usr_bo"] } } })).toEqual(
      idsOf(nobodys, api, ops, child),
    );
    expect(keep({ assignee: { null: false } })).toEqual(idsOf(mine, bos));
    expect(keep({ creator: { id: { eq: "usr_me" } } })).toEqual(idsOf(bos));
    expect(keep({ creator: { active: { eq: false } } })).toEqual(idsOf(mine));
    expect(keep({ creator: { name: { containsIgnoreCase: "BO" } } })).toEqual(idsOf(mine));
  });

  it("compares priority, estimate and number", () => {
    expect(keep({ priority: { in: [1, 4] } })).toEqual(idsOf(mine, ops));
    expect(keep({ priority: { lte: 3, gt: 0 } })).toEqual(idsOf(mine, child));
    expect(keep({ estimate: { gte: 2 } })).toEqual(idsOf(mine));
    expect(keep({ estimate: { null: true } })).toEqual(idsOf(bos, nobodys, api, ops, child));
    expect(keep({ number: { eq: mine.number } })).toEqual(idsOf(mine));
  });

  it("reads labels by id, name or group, any or every, and none", () => {
    expect(keep({ labels: { some: { id: { in: ["lbl_api"] } } } })).toEqual(idsOf(api));
    expect(keep({ labels: { some: { name: { eq: "Bug" } } } })).toEqual(idsOf(nobodys, api));
    expect(keep({ labels: { some: { parent: { id: { eq: "lbl_area" } } } } })).toEqual(idsOf(api));
    // Every label of the issue is not API: issues without a label hold too.
    expect(keep({ labels: { every: { id: { neq: "lbl_api" } } } })).toEqual(
      idsOf(mine, bos, nobodys, ops, child),
    );
    // "Some label other than API" keeps issues without labels too, as Linear does.
    expect(keep({ labels: { some: { id: { neq: "lbl_api" } } } })).toEqual(
      idsOf(mine, bos, nobodys, api, ops, child),
    );
    expect(keep({ labels: { some: { id: { nin: ["lbl_api", "lbl_bug"] } } } })).toEqual(
      idsOf(mine, bos, ops, child),
    );
    expect(
      keep({
        and: [
          { labels: { some: { id: { eq: "lbl_bug" } } } },
          { labels: { some: { id: { eq: "lbl_api" } } } },
        ],
      }),
    ).toEqual(idsOf(api));
  });

  it("reads project, milestone, team and cycle", () => {
    expect(keep({ project: { id: { eq: "prj_api" } } })).toEqual(idsOf(api));
    expect(keep({ project: { status: { type: { eq: "started" } } } })).toEqual(idsOf(api));
    expect(keep({ project: { id: { neq: "prj_api" } } })).toEqual(
      idsOf(mine, bos, nobodys, ops, child),
    );
    expect(keep({ project: { null: true } })).toEqual(idsOf(mine, bos, nobodys, ops, child));
    expect(keep({ projectMilestone: { name: { eq: "Beta" } } })).toEqual(idsOf(api));
    expect(keep({ team: { key: { in: ["OPS"] } } })).toEqual(idsOf(ops));
    expect(keep({ team: { id: { neq: "ops" } } })).toEqual(idsOf(mine, bos, nobodys, api, child));
    expect(keep({ cycle: { number: { eq: 7 } } })).toEqual(idsOf(api));
    expect(keep({ cycle: { null: false } })).toEqual(idsOf(api));
  });

  it("reads parent, subscribers, title and ids", () => {
    expect(keep({ parent: { null: false } })).toEqual(idsOf(child));
    expect(keep({ parent: { id: { eq: mine.id } } })).toEqual(idsOf(child));
    expect(keep({ subscribers: { some: { isMe: { eq: true } } } })).toEqual(idsOf(ops));
    expect(keep({ title: { containsIgnoreCaseAndAccent: "rate LÍMIT" } })).toEqual(idsOf(api));
    // Case only: an accent still counts.
    expect(keep({ title: { containsIgnoreCase: "rate LIMIT" } })).toEqual(idsOf(api));
    expect(keep({ title: { containsIgnoreCase: "rate LÍMIT" } })).toEqual([]);
    expect(keep({ title: { startsWith: "Rate" } })).toEqual(idsOf(api));
    expect(keep({ title: { notContains: "Synthetic" } })).toEqual(idsOf(api));
    expect(keep({ id: { in: [mine.id, ops.id] } })).toEqual(idsOf(mine, ops));
  });

  it("compares dates, absolute and from now", () => {
    expect(keep({ createdAt: { gt: "-P1W" } })).toEqual(idsOf(api));
    expect(keep({ createdAt: { lt: "2026-06-01T00:00:00.000Z" } })).toEqual(
      idsOf(mine, bos, nobodys, ops, child),
    );
    expect(keep({ completedAt: { gte: "-P2D" } })).toEqual(idsOf(nobodys));
    expect(keep({ completedAt: { null: true } }).length).toBe(5);
    expect(keep({ dueDate: { lte: "P1W" } })).toEqual(idsOf(api));
    expect(keep({ dueDate: { eq: "2026-06-20" } })).toEqual(idsOf(api));
    expect(linearDateValue("-P1M", NOW)).toBe(Date.parse("2026-05-15T12:00:00.000Z"));
    expect(linearDateValue("PT2H", NOW)).toBe(NOW + 2 * 3_600_000);
  });

  it("nests and and or at the root", () => {
    expect(
      keep({
        or: [
          { and: [{ priority: { eq: 1 } }, { assignee: { isMe: { eq: true } } }] },
          { team: { key: { eq: "OPS" } } },
        ],
      }),
    ).toEqual(idsOf(mine, ops));
    expect(keep({ or: [] })).toEqual([]);
  });

  it("sends to Linear what it has not seen Linear settle", () => {
    // Issues without a value, against "other than" on their own nullable fields or by name.
    expect(translateLinearFilter({ estimate: { neq: 3 } }, workspace)).toBeNull();
    expect(translateLinearFilter({ completedAt: { nin: ["-P1D"] } }, workspace)).toBeNull();
    expect(translateLinearFilter({ assignee: { name: { neq: "Bo" } } }, workspace)).toBeNull();
    expect(
      translateLinearFilter({ labels: { some: { name: { neq: "Bug" } } } }, workspace),
    ).toBeNull();
    // Finds nothing in Linear, even issues without labels.
    expect(translateLinearFilter({ labels: { null: true } }, workspace)).toBeNull();
    // Not nullable: translated.
    expect(translateLinearFilter({ state: { name: { neq: "Todo" } } }, workspace)).not.toBeNull();
    expect(translateLinearFilter({ priority: { neq: 1 } }, workspace)).not.toBeNull();
  });

  it("names nothing it does not know, so Linear lists those issues", () => {
    expect(translateLinearFilter({ searchableContent: { contains: "x" } }, workspace)).toBeNull();
    expect(translateLinearFilter({ assignee: { email: { eq: "x" } } }, workspace)).toBeNull();
    expect(translateLinearFilter({ labels: { length: { eq: 2 } } }, workspace)).toBeNull();
    expect(translateLinearFilter({ cycle: { isActive: { eq: true } } }, workspace)).toBeNull();
    expect(translateLinearFilter({ priority: { like: 1 } }, workspace)).toBeNull();
    expect(
      translateLinearFilter(
        { and: [{ priority: { eq: 1 } }, { hasBlockedByRelations: {} }] },
        workspace,
      ),
    ).toBeNull();
    expect(translateLinearFilter([], workspace)).toBeNull();
  });
});

const view = (patch: Partial<LinearCustomView>): LinearCustomView => ({
  id: "view",
  name: "View",
  description: null,
  icon: null,
  color: null,
  modelName: "Issue",
  shared: false,
  teamId: null,
  ownerId: "usr_me",
  filterData: {},
  projectFilterData: null,
  values: null,
  userPreferences: null,
  organizationPreferences: null,
  updatedAt: daysAgo(1),
  ...patch,
});
const preferences = (patch: Partial<NonNullable<LinearCustomView["values"]>>) => ({
  layout: null,
  issueGrouping: null,
  issueSubGrouping: null,
  viewOrdering: null,
  viewOrderingDirection: null,
  showCompletedIssues: null,
  showSubIssues: null,
  showEmptyGroups: null,
  showTriageIssues: null,
  ...patch,
});

describe("linearViewFilter", () => {
  it("adds a team view's own team, which filterData leaves out", () => {
    const node = linearViewFilter(view({ teamId: "ops", filterData: null }), workspace);
    expect(node).not.toBeNull();
    const kept = filterLinearIssues(
      all,
      workspace,
      { conditions: node === null ? [] : [node], text: "", completed: "all" },
      NOW,
    );
    expect(kept.map((entry) => entry.id)).toEqual([ops.id]);
    expect(
      linearViewFilter(view({ filterData: { description: { contains: "x" } } }), workspace),
    ).toBeNull();
  });
});

describe("linearViewDisplay", () => {
  it("takes the viewer's preferences, then the workspace's, then the view's", () => {
    expect(
      linearViewDisplay(
        view({
          values: preferences({
            issueGrouping: "project",
            viewOrdering: "title",
            showCompletedIssues: "none",
            layout: "list",
          }),
          organizationPreferences: preferences({
            issueGrouping: "label",
            layout: "board",
            issueSubGrouping: "assignee",
            showEmptyGroups: false,
          }),
          userPreferences: preferences({
            viewOrdering: "createdAt",
            viewOrderingDirection: "asc",
            showSubIssues: false,
          }),
        }),
      ),
    ).toEqual({
      layout: "board",
      grouping: "label",
      subGrouping: "assignee",
      emptyGroups: false,
      ordering: "created",
      reversed: true,
      completed: "none",
      subIssues: false,
    });
  });

  it("falls to Linear's defaults for values it does not show", () => {
    expect(
      linearViewDisplay(
        view({
          values: preferences({
            issueGrouping: "team",
            viewOrdering: "estimate",
            showCompletedIssues: "week",
          }),
        }),
      ),
    ).toEqual({
      layout: "list",
      grouping: "status",
      subGrouping: "none",
      emptyGroups: null,
      ordering: "priority",
      reversed: false,
      completed: "week",
      subIssues: true,
    });
    expect(
      linearViewDisplay(view({ values: preferences({ issueGrouping: "workflowState" }) })).grouping,
    ).toBe("status");
  });
});

describe("linearViewSections", () => {
  const teamView = view({ id: "v_team", name: "Ops board", teamId: "ops", shared: true });
  const personal = view({ id: "v_mine", name: "Mine" });
  const shared = view({ id: "v_shared", name: "Bugs", shared: true });
  const projects = view({ id: "v_projects", name: "Roadmap", modelName: "Project" });
  const hiddenView = view({ id: "v_hidden", name: "Old", shared: true });
  const favorite = (patch: Partial<LinearWorkspace["favorites"][number]>) => ({
    id: "fav",
    type: "customView",
    sortOrder: 0,
    parentId: null,
    folderName: null,
    customViewId: null,
    projectId: null,
    cycleId: null,
    predefinedViewType: null,
    predefinedViewTeamId: null,
    ...patch,
  });
  const sections = linearViewSections(
    {
      teams: workspace.teams,
      views: [teamView, personal, shared, projects, hiddenView],
      favorites: [
        favorite({ id: "f_folder", type: "folder", folderName: "Daily", sortOrder: 3 }),
        favorite({ id: "f_shared", customViewId: "v_shared", parentId: "f_folder", sortOrder: 2 }),
        favorite({ id: "f_team", customViewId: "v_team", parentId: "f_folder", sortOrder: 1 }),
        favorite({ id: "f_hidden", customViewId: "v_hidden", sortOrder: 0 }),
        favorite({
          id: "f_triage",
          type: "predefinedView",
          predefinedViewType: "triage",
          predefinedViewTeamId: "eng",
          sortOrder: 1,
        }),
        favorite({ id: "f_project", type: "project", projectId: "prj_api", sortOrder: 2 }),
        favorite({ id: "f_inbox", type: "predefinedView", predefinedViewType: "inbox" }),
        favorite({ id: "f_empty", type: "folder", folderName: "Empty", sortOrder: 4 }),
      ],
    },
    new Set(["v_hidden"]),
  );

  it("groups views as Linear's sidebar does, hidden ones apart", () => {
    expect(sections.teams).toEqual([{ teamId: "ops", views: [teamView] }]);
    expect(sections.personal).toEqual([personal]);
    expect(sections.shared).toEqual([shared]);
    expect(sections.projects).toEqual([projects]);
    expect(sections.hidden).toEqual([hiddenView]);
  });

  it("keeps the favorites' order and folders, without hidden views or what it cannot show", () => {
    expect(
      sections.favorites.map((entry) =>
        entry.kind === "folder" ? [entry.name, entry.entries.map((child) => child.id)] : entry.id,
      ),
    ).toEqual(["f_triage", "f_project", ["Daily", ["f_team", "f_shared"]]]);
    expect(sections.favorites[0]).toEqual({
      kind: "builtIn",
      id: "f_triage",
      viewType: "triage",
      teamId: "eng",
    });
  });
});
