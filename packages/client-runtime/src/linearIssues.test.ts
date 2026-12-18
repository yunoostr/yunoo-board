import {
  IssueTrackerAccountId,
  IssueTrackerKind,
  ProjectId,
  type IssueTrackerProjectBinding,
  type LinearIssue,
  type LinearWorkspace,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  LINEAR_DEFAULT_VIEWS,
  LINEAR_ME,
  filterLinearIssues,
  groupLinearIssues,
  linearDetailProject,
  linearIssueActionChoices,
  linearIssueRange,
  linearStatusChoices,
  sortLinearIssues,
  type LinearIssueFilter,
} from "./linearIssues.ts";

const NOW = Date.parse("2026-06-15T12:00:00.000Z");
const daysAgo = (days: number) => DateTime.formatIso(DateTime.makeUnsafe(NOW - days * 86_400_000));

const state = (id: string, teamId: string, name: string, type: string, position: number) => ({
  id,
  teamId,
  name,
  type,
  color: "#888888",
  position,
});

const workspace: LinearWorkspace = {
  organization: { id: "org", name: "Acme", urlKey: "acme" },
  viewerId: "usr_me",
  teams: [],
  states: [
    state("eng_triage", "eng", "Triage", "triage", 0),
    state("eng_backlog", "eng", "Backlog", "backlog", 0),
    state("eng_todo", "eng", "Todo", "unstarted", 0),
    state("eng_doing", "eng", "In Progress", "started", 0),
    state("eng_done", "eng", "Done", "completed", 0),
    state("ops_todo", "ops", "Todo", "unstarted", 0),
    state("ops_review", "ops", "Review", "started", 1),
  ],
  labels: [
    { id: "lbl_bug", name: "Bug", color: "#f00", teamId: null, parentId: null, isGroup: false },
    { id: "lbl_api", name: "API", color: "#00f", teamId: null, parentId: null, isGroup: false },
  ],
  users: [
    { id: "usr_me", name: "Me", displayName: "me", avatarUrl: null, active: true },
    { id: "usr_bo", name: "Bo", displayName: "bo", avatarUrl: null, active: true },
  ],
  projectStatuses: [],
  projects: [],
  milestones: [],
  cycles: [],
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

const filter = (patch: Partial<LinearIssueFilter>): LinearIssueFilter => ({
  conditions: [],
  text: "",
  completed: "all",
  ...patch,
});
const ids = (issues: ReadonlyArray<LinearIssue>) => issues.map((entry) => entry.identifier);
const view = (key: string) => LINEAR_DEFAULT_VIEWS.find((entry) => entry.key === key)!;

describe("filterLinearIssues", () => {
  const mine = issue({ assigneeId: "usr_me", creatorId: "usr_bo", stateId: "eng_doing" });
  const created = issue({ assigneeId: "usr_bo", creatorId: "usr_me", stateId: "eng_backlog" });
  const followed = issue({ subscribed: true, stateId: "eng_triage", labelIds: ["lbl_bug"] });
  const doneLately = issue({ stateId: "eng_done", completedAt: daysAgo(2) });
  const doneLongAgo = issue({ stateId: "eng_done", completedAt: daysAgo(20) });
  const otherTeam = issue({ teamId: "ops", stateId: "ops_todo", priority: 1 });
  const all = [mine, created, followed, doneLately, doneLongAgo, otherTeam];
  const run = (patch: Partial<LinearIssueFilter>) =>
    ids(filterLinearIssues(all, workspace, filter(patch), NOW));

  it("recodes Linear's built-in views", () => {
    expect(run({ conditions: view("myIssues").conditions })).toEqual([mine.identifier]);
    expect(run({ conditions: view("myIssuesCreatedByMe").conditions })).toEqual([
      created.identifier,
    ]);
    expect(run({ conditions: view("myIssuesSubscribedTo").conditions })).toEqual([
      followed.identifier,
    ]);
    expect(run({ conditions: view("activeIssues").conditions })).toEqual([
      mine.identifier,
      otherTeam.identifier,
    ]);
    expect(run({ conditions: view("backlog").conditions })).toEqual([created.identifier]);
    expect(run({ conditions: view("triage").conditions })).toEqual([followed.identifier]);
    expect(run({ conditions: view("allIssues").conditions })).toHaveLength(all.length);
  });

  it("keeps an issue when every condition holds for any of its values", () => {
    expect(
      run({
        conditions: [
          { field: "assignee", values: [LINEAR_ME, null] },
          { field: "team", values: ["eng"] },
        ],
      }),
    ).toEqual([
      mine.identifier,
      followed.identifier,
      doneLately.identifier,
      doneLongAgo.identifier,
    ]);
    expect(run({ conditions: [{ field: "label", values: [null] }] })).not.toContain(
      followed.identifier,
    );
    expect(run({ conditions: [{ field: "priority", values: [1] }] })).toEqual([
      otherTeam.identifier,
    ]);
    // A condition with nothing picked leaves the list as it is.
    expect(run({ conditions: [{ field: "label", values: [] }] })).toHaveLength(all.length);
  });

  it("finds text in the key or the title", () => {
    expect(run({ text: otherTeam.identifier.toLowerCase() })).toEqual([otherTeam.identifier]);
    expect(run({ text: `ISSUE ${mine.number}` })).toEqual([mine.identifier]);
  });

  it("shows completed issues of all time, of the past day, week or month, or none", () => {
    expect(run({ completed: "all" })).toContain(doneLongAgo.identifier);
    expect(run({ completed: "week" })).toEqual(expect.arrayContaining([doneLately.identifier]));
    expect(run({ completed: "week" })).not.toContain(doneLongAgo.identifier);
    expect(run({ completed: "day" })).not.toContain(doneLately.identifier);
    expect(run({ completed: "month" })).toContain(doneLongAgo.identifier);
    expect(run({ completed: "none" })).not.toContain(doneLately.identifier);
  });

  it("leaves sub-issues out when asked", () => {
    const child = issue({ parentId: mine.id });
    const shown = (subIssues: boolean) =>
      ids(filterLinearIssues([mine, child], workspace, filter({ subIssues }), NOW));
    expect(shown(true)).toEqual(ids([mine, child]));
    expect(shown(false)).toEqual(ids([mine]));
  });
});

describe("sortLinearIssues", () => {
  const urgent = issue({ priority: 1, updatedAt: daysAgo(5), title: "b" });
  const none = issue({ priority: 0, updatedAt: daysAgo(1), title: "a" });
  const low = issue({ priority: 4, updatedAt: daysAgo(3), createdAt: daysAgo(1), title: "c" });

  it("orders by priority with no priority last, by date, by title or by hand", () => {
    expect(ids(sortLinearIssues([none, low, urgent], "priority"))).toEqual(
      ids([urgent, low, none]),
    );
    expect(ids(sortLinearIssues([urgent, low, none], "updated"))).toEqual(ids([none, low, urgent]));
    expect(ids(sortLinearIssues([urgent, none, low], "created"))[0]).toBe(low.identifier);
    expect(ids(sortLinearIssues([low, urgent, none], "title"))).toEqual(ids([none, urgent, low]));
    expect(ids(sortLinearIssues([low, none, urgent], "manual"))).toEqual(ids([urgent, none, low]));
  });

  it("turns an ordering over", () => {
    expect(ids(sortLinearIssues([urgent, low, none], "updated", true))).toEqual(
      ids([urgent, low, none]),
    );
    expect(ids(sortLinearIssues([low, urgent, none], "title", true))).toEqual(
      ids([low, urgent, none]),
    );
  });
});

describe("groupLinearIssues", () => {
  it("merges a status name across teams, in Linear's order of types, empty groups left out", () => {
    const todo = issue({ stateId: "eng_todo" });
    const opsTodo = issue({ teamId: "ops", stateId: "ops_todo" });
    const review = issue({ teamId: "ops", stateId: "ops_review" });
    const triage = issue({ stateId: "eng_triage" });
    const groups = groupLinearIssues([todo, opsTodo, review, triage], "status", workspace);
    expect(groups.map((group) => [group.key, ids(group.issues)])).toEqual([
      ["triage:Triage", ids([triage])],
      ["started:Review", ids([review])],
      ["unstarted:Todo", ids([todo, opsTodo])],
    ]);
  });

  it("puts an issue under each of its labels and the ones without last", () => {
    const both = issue({ labelIds: ["lbl_bug", "lbl_api"] });
    const bare = issue({});
    const groups = groupLinearIssues([bare, both], "label", workspace);
    expect(groups.map((group) => [group.value, ids(group.issues)])).toEqual([
      ["lbl_api", ids([both])],
      ["lbl_bug", ids([both])],
      [null, ids([bare])],
    ]);
  });

  it("groups by priority, urgent first and none last", () => {
    const groups = groupLinearIssues(
      [issue({ priority: 0 }), issue({ priority: 3 }), issue({ priority: 1 })],
      "priority",
      workspace,
    );
    expect(groups.map((group) => group.value)).toEqual([1, 3, 0]);
  });
});

describe("linearStatusChoices", () => {
  it("lists each status name of a type once, with every team's state of it", () => {
    const todo = linearStatusChoices(workspace.states).find((choice) => choice.name === "Todo");
    expect(todo?.stateIds).toEqual(["eng_todo", "ops_todo"]);
    expect(linearStatusChoices(workspace.states).map((choice) => choice.type)[0]).toBe("triage");
  });
});

describe("linearDetailProject", () => {
  const bound = ProjectId.make("p-bound");
  const other = ProjectId.make("p-other");
  const plain = ProjectId.make("p-plain");
  const linear = IssueTrackerKind.make("linear");
  const bindings: Record<ProjectId, IssueTrackerProjectBinding> = {};
  bindings[bound] = { tracker: linear, scope: "OPS", additionalScopes: ["ENG"] };
  bindings[other] = {
    tracker: linear,
    accountId: IssueTrackerAccountId.make("acc-2"),
    scope: "WEB",
  };
  const projectIds = [plain, other, bound];

  it("prefers a project bound to the issue's team with the same account", () => {
    expect(
      linearDetailProject({ accountId: undefined, teamKey: "eng", projectIds, bindings }),
    ).toBe(bound);
    expect(linearDetailProject({ accountId: "acc-2", teamKey: "ENG", projectIds, bindings })).toBe(
      other,
    );
  });

  it("falls back on an unbound project for the first account only", () => {
    expect(
      linearDetailProject({ accountId: undefined, teamKey: "ENG", projectIds: [plain], bindings }),
    ).toBe(plain);
    expect(
      linearDetailProject({ accountId: "acc-3", teamKey: "ENG", projectIds, bindings }),
    ).toBeNull();
  });
});

describe("linearIssueActionChoices", () => {
  const team = (id: string) => ({ id, teamIds: [id] });
  const project = (id: string, teamIds: ReadonlyArray<string>, sortOrder: number) => ({
    id,
    name: id,
    icon: null,
    color: "#000",
    url: `https://linear.app/acme/project/${id}`,
    statusId: "ps",
    priority: 0,
    leadId: null,
    teamIds,
    startDate: null,
    targetDate: null,
    progress: 0,
    sortOrder,
  });
  const scoped: LinearWorkspace = {
    ...workspace,
    labels: [
      ...workspace.labels,
      {
        id: "lbl_eng",
        name: "Eng only",
        color: "#0f0",
        teamId: "eng",
        parentId: null,
        isGroup: false,
      },
      { id: "lbl_group", name: "Area", color: "#0f0", teamId: null, parentId: null, isGroup: true },
    ],
    users: [
      ...workspace.users,
      { id: "usr_gone", name: "Gone", displayName: "gone", avatarUrl: null, active: false },
    ],
    projects: [project("both", ["eng", "ops"], 2), project("eng_only", [team("eng").id], 1)],
    milestones: [
      { id: "ms_both", projectId: "both", name: "M1", targetDate: null, progress: 0, sortOrder: 0 },
      {
        id: "ms_eng",
        projectId: "eng_only",
        name: "M1",
        targetDate: null,
        progress: 0,
        sortOrder: 0,
      },
    ],
  };

  it("offers one team's own statuses, labels and projects", () => {
    const choices = linearIssueActionChoices(scoped, [issue({}), issue({})]);
    expect(choices.states.map((choice) => choice.name)).toEqual([
      "Triage",
      "In Progress",
      "Todo",
      "Backlog",
      "Done",
    ]);
    expect(choices.labels.map((label) => label.id)).toEqual(["lbl_api", "lbl_bug", "lbl_eng"]);
    expect(choices.projects.map((entry) => entry.id)).toEqual(["eng_only", "both"]);
    expect(choices.users.map((user) => user.id)).toEqual(["usr_bo", "usr_me"]);
  });

  it("offers across teams only what fits every issue, a shared status name once", () => {
    const choices = linearIssueActionChoices(scoped, [issue({}), issue({ teamId: "ops" })]);
    expect(choices.states.find((choice) => choice.name === "Todo")?.stateIds).toEqual([
      "eng_todo",
      "ops_todo",
    ]);
    expect(choices.labels.map((label) => label.id)).toEqual(["lbl_api", "lbl_bug"]);
    expect(choices.projects.map((entry) => entry.id)).toEqual(["both"]);
    expect(choices.milestones.map((entry) => entry.id)).toEqual(["ms_both"]);
  });
});

describe("linearIssueRange", () => {
  const order = [issue({}), issue({}), issue({}), issue({})];
  const [first, second, third, fourth] = order.map((entry) => entry.id);

  it("takes every issue between the two, either way", () => {
    expect(linearIssueRange(order, second!, fourth!)).toEqual([second, third, fourth]);
    expect(linearIssueRange(order, third!, first!)).toEqual([first, second, third]);
  });

  it("takes the one clicked when the first is gone from the list", () => {
    expect(linearIssueRange(order, "iss_gone", third!)).toEqual([third]);
  });
});
