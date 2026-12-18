import { describe, expect, it } from "@effect/vitest";
import type { LinearWorkspace, LinearWorkspaceEvent } from "@yunoo/contracts";
import * as IssueTrackerHost from "@yunoo/source-control-core/server/IssueTrackerHost";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import * as IssueTrackerBindings from "../persistence/IssueTrackerBindings.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as LinearWorkspaces from "./LinearWorkspaces.ts";

/** A made-up workspace: one team, its statuses, a label, a user, a view and a favorite. */
const ORGANIZATION = { id: "org_acme", name: "Acme", urlKey: "acme" };
const PAGE = { hasNextPage: false, endCursor: null };
const PREFERENCES = {
  layout: "list",
  issueGrouping: "workflowState",
  issueSubGrouping: null,
  viewOrdering: "priority",
  viewOrderingDirection: null,
  showCompletedIssues: "week",
  showSubIssues: true,
  showEmptyGroups: null,
  showTriageIssues: null,
};

const at = (second: number) =>
  DateTime.formatIso(DateTime.makeUnsafe(Date.UTC(2026, 0, 1) + second * 1000));

const issueNode = (number: number, updatedSecond = number) => ({
  id: `iss_${number}`,
  identifier: `ENG-${number}`,
  number,
  title: `Synthetic issue ${number}`,
  url: `https://linear.app/acme/issue/ENG-${number}`,
  priority: number % 5,
  estimate: null,
  sortOrder: number,
  prioritySortOrder: number,
  dueDate: null,
  createdAt: at(number),
  updatedAt: at(updatedSecond),
  startedAt: null,
  completedAt: null,
  canceledAt: null,
  archivedAt: null as string | null,
  labelIds: ["lbl_bug"],
  team: { id: "team_eng" },
  state: { id: "st_todo" },
  assignee: { id: "usr_ada" },
  creator: { id: "usr_ada" },
  project: null,
  projectMilestone: null,
  cycle: null,
  parent: null,
  subscribers: { nodes: [] as Array<{ readonly id: string }> },
});
type IssueNode = ReturnType<typeof issueNode>;

/** What `issueBatchUpdate` is sent. */
interface IssueUpdateVariables {
  readonly ids: ReadonlyArray<string>;
  readonly input: {
    readonly stateId?: string;
    readonly priority?: number;
    readonly assigneeId?: string | null;
    readonly addedLabelIds?: ReadonlyArray<string>;
    readonly removedLabelIds?: ReadonlyArray<string>;
  };
}

interface IssuesVariables extends Partial<IssueUpdateVariables> {
  readonly first: number;
  readonly after: string | null;
  readonly filter: { readonly updatedAt?: { readonly gte?: string } } | null;
  readonly includeArchived: boolean;
  /** A saved view's id, for its issues. */
  readonly id?: string;
}

/** Answers each workspace query the way Linear would, from records a test can change. */
function fakeLinear(count: number) {
  const issues = new Map<string, IssueNode>();
  for (let number = 1; number <= count; number++) issues.set(`iss_${number}`, issueNode(number));
  const state = {
    online: true,
    connected: true,
    /** Linear refuses to list the issues the viewer follows. */
    subscribedFails: false,
    viewName: "Urgent",
    /** Linear refuses every write. */
    writeFails: false,
    /** When Linear last wrote, as seconds into the fake's clock. */
    writtenAt: 1000,
  };
  /** The issues the key's own user follows. */
  const followed = new Set<string>();
  const requests: Array<{ readonly operation: string; readonly variables: IssuesVariables }> = [];
  const live = () => [...issues.values()].filter((issue) => issue.archivedAt === null);

  const answer = (operation: string, variables: IssuesVariables): unknown => {
    switch (operation) {
      case "YunooWorkspaceOrganization":
        return {
          viewer: { id: "usr_ada" },
          organization: ORGANIZATION,
          myIssues: { preferences: PREFERENCES },
          myIssuesCreatedByMe: null,
          myIssuesSubscribedTo: null,
          activeIssues: null,
          backlog: null,
          allIssues: null,
          triage: null,
        };
      case "YunooWorkspaceTeams":
        return {
          teams: {
            nodes: [
              {
                id: "team_eng",
                key: "ENG",
                name: "Engineering",
                icon: null,
                color: null,
                cyclesEnabled: false,
                triageEnabled: true,
                issueCount: live().length,
              },
            ],
            pageInfo: PAGE,
          },
        };
      case "YunooWorkspaceStates":
        return {
          workflowStates: {
            nodes: [
              { id: "st_todo", name: "Todo", type: "unstarted", color: "#999", position: 0 },
              { id: "st_done", name: "Done", type: "completed", color: "#0a0", position: 1 },
            ].map((node) => ({ ...node, team: { id: "team_eng" } })),
            pageInfo: PAGE,
          },
        };
      case "YunooWorkspaceLabels":
        return {
          issueLabels: {
            nodes: [
              {
                id: "lbl_bug",
                name: "Bug",
                color: "#f00",
                isGroup: false,
                team: { id: "team_eng" },
                parent: null,
              },
              {
                id: "lbl_ui",
                name: "UI",
                color: "#0f0",
                isGroup: false,
                team: null,
                parent: null,
              },
            ],
            pageInfo: PAGE,
          },
        };
      case "YunooWorkspaceUsers":
        return {
          users: {
            nodes: [
              { id: "usr_ada", name: "Ada", displayName: "ada", avatarUrl: null, active: true },
            ],
            pageInfo: PAGE,
          },
        };
      case "YunooWorkspaceProjectStatuses":
        return {
          projectStatuses: {
            nodes: [
              {
                id: "ps_started",
                name: "In Progress",
                type: "started",
                color: "#00f",
                position: 1,
              },
            ],
            pageInfo: PAGE,
          },
        };
      case "YunooWorkspaceProjects":
        return { projects: { nodes: [], pageInfo: PAGE } };
      case "YunooWorkspaceMilestones":
        return { projectMilestones: { nodes: [], pageInfo: PAGE } };
      case "YunooWorkspaceCycles":
        return { cycles: { nodes: [], pageInfo: PAGE } };
      case "YunooWorkspaceViews":
        return {
          customViews: {
            nodes: [
              {
                id: "view_urgent",
                name: state.viewName,
                description: null,
                icon: null,
                color: null,
                modelName: "Issue",
                shared: true,
                updatedAt: at(0),
                filterData: { priority: { in: [1] } },
                projectFilterData: null,
                team: { id: "team_eng" },
                owner: { id: "usr_ada" },
                viewPreferencesValues: PREFERENCES,
                userViewPreferences: null,
                organizationViewPreferences: null,
              },
            ],
            pageInfo: PAGE,
          },
        };
      case "YunooWorkspaceFavorites":
        return {
          favorites: {
            nodes: [
              {
                id: "fav_urgent",
                type: "customView",
                sortOrder: 1,
                folderName: null,
                predefinedViewType: null,
                parent: null,
                customView: { id: "view_urgent" },
                project: null,
                cycle: null,
                predefinedViewTeam: null,
              },
            ],
            pageInfo: PAGE,
          },
        };
      case "YunooWorkspaceIssues": {
        const since = variables.filter?.updatedAt?.gte;
        const matching = [...issues.values()]
          .filter((issue) => variables.includeArchived || issue.archivedAt === null)
          .filter((issue) => since === undefined || issue.updatedAt >= since)
          .toSorted((left, right) => left.updatedAt.localeCompare(right.updatedAt));
        const start = variables.after === null ? 0 : Number(variables.after);
        const end = start + variables.first;
        return {
          issues: {
            nodes: matching.slice(start, end).map((issue) => ({
              ...issue,
              subscribers: { nodes: followed.has(issue.id) ? [{ id: "usr_ada" }] : [] },
            })),
            pageInfo: { hasNextPage: end < matching.length, endCursor: String(end) },
          },
        };
      }
      case "YunooWorkspaceViewIssues":
        return variables.id === "view_urgent"
          ? {
              customView: {
                issues: {
                  nodes: live()
                    .filter((issue) => issue.priority === 1)
                    .map((issue) => ({ id: issue.id })),
                  pageInfo: PAGE,
                },
              },
            }
          : undefined;
      case "YunooIssueBatchUpdate": {
        if (state.writeFails) return undefined;
        const { ids = [], input = {} } = variables;
        const written = ids.flatMap((id) => {
          const issue = issues.get(id);
          if (issue === undefined) return [];
          const labelIds = [
            ...issue.labelIds.filter((label) => !input.removedLabelIds?.includes(label)),
            ...(input.addedLabelIds ?? []),
          ];
          const next: IssueNode = {
            ...issue,
            updatedAt: at(++state.writtenAt),
            labelIds,
            ...(input.stateId === undefined ? {} : { state: { id: input.stateId } }),
            ...(input.priority === undefined ? {} : { priority: input.priority }),
          };
          issues.set(id, next);
          return [next];
        });
        return { issueBatchUpdate: { success: true, issues: written } };
      }
      case "YunooWorkspaceSubscribedIssues":
        if (state.subscribedFails) return undefined;
        return {
          issues: {
            nodes: live()
              .filter((issue) => followed.has(issue.id))
              .map((issue) => ({ id: issue.id })),
            pageInfo: PAGE,
          },
        };
      default:
        return undefined;
    }
  };

  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        const body = request.body;
        const text = body._tag === "Uint8Array" ? new TextDecoder().decode(body.body) : "{}";
        const parsed = JSON.parse(text) as { query: string; variables: IssuesVariables };
        const operation = /^(?:query|mutation) (\w+)/.exec(parsed.query)?.[1] ?? "?";
        requests.push({ operation, variables: parsed.variables });
        const data = state.online ? answer(operation, parsed.variables) : undefined;
        const response =
          data === undefined
            ? new Response(JSON.stringify({ errors: [{ message: "Linear is unreachable." }] }), {
                status: 503,
                headers: { "content-type": "application/json" },
              })
            : new Response(JSON.stringify({ data }), {
                status: 200,
                headers: { "content-type": "application/json" },
              });
        return HttpClientResponse.fromWeb(request, response);
      }),
    ),
  );
  const host = Layer.succeed(
    IssueTrackerHost.IssueTrackerHost,
    IssueTrackerHost.IssueTrackerHost.of({
      credentials: {
        get: () =>
          Effect.sync(() =>
            state.connected ? Option.some({ token: "lin_api_test", fields: {} }) : Option.none(),
          ),
      },
    }),
  );
  const layer = Layer.mergeAll(
    IssueTrackerBindings.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)),
    http,
    host,
  );
  return { issues, state, followed, requests, layer };
}

/** Collects one subscription's events; the subscription ends with the enclosing scope. */
const subscribe = Effect.fn(function* () {
  const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
  const events = yield* Queue.unbounded<LinearWorkspaceEvent>();
  yield* workspaces.events(null).pipe(
    Stream.runForEach((event) => Queue.offer(events, event)),
    Effect.forkScoped,
  );
  return events;
});

const issueRequests = (requests: ReturnType<typeof fakeLinear>["requests"]) =>
  requests.filter((request) => request.operation === "YunooWorkspaceIssues");

describe("LinearWorkspaces", () => {
  it.effect("reads the whole workspace page by page, then only what changed", () => {
    const linear = fakeLinear(230);
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const events = yield* subscribe();

      const snapshot = yield* Queue.take(events);
      if (snapshot.type !== "snapshot")
        throw new Error(`expected a snapshot, got ${snapshot.type}`);
      expect(snapshot.issues).toHaveLength(230);
      expect(snapshot.workspace.organization).toEqual(ORGANIZATION);
      expect(snapshot.workspace.states.map((state) => [state.id, state.teamId])).toEqual([
        ["st_todo", "team_eng"],
        ["st_done", "team_eng"],
      ]);
      expect(snapshot.workspace.views[0]).toMatchObject({
        teamId: "team_eng",
        filterData: { priority: { in: [1] } },
        values: { layout: "list" },
      });
      expect(snapshot.workspace.favorites[0]?.customViewId).toBe("view_urgent");
      expect(snapshot.workspace.viewPreferences).toEqual([
        { viewType: "myIssues", preferences: PREFERENCES },
      ]);
      expect(snapshot.issues.find((issue) => issue.id === "iss_7")).toMatchObject({
        teamId: "team_eng",
        stateId: "st_todo",
        assigneeId: "usr_ada",
        labelIds: ["lbl_bug"],
        priority: 2,
        projectId: null,
      });
      expect((yield* Queue.take(events)).type).toBe("status");

      // Every kind of record is its own request, and issues come 100 at a time.
      expect(new Set(linear.requests.map((request) => request.operation)).size).toBe(13);
      expect(issueRequests(linear.requests).map((request) => request.variables)).toEqual([
        { first: 100, after: null, filter: null, includeArchived: false },
        { first: 100, after: "100", filter: null, includeArchived: false },
        { first: 100, after: "200", filter: null, includeArchived: false },
      ]);

      expect(yield* workspaces.list).toEqual({
        workspaces: [{ organization: ORGANIZATION, syncedAt: expect.any(String) }],
      });

      // An issue is created, one is edited and one is archived; a write asks for a refresh.
      linear.requests.length = 0;
      linear.issues.set("iss_231", issueNode(231, 300));
      linear.issues.set("iss_5", { ...issueNode(5, 301), title: "Renamed" });
      linear.issues.set("iss_6", { ...issueNode(6, 302), archivedAt: at(302) });
      yield* workspaces.refresh(null);

      const upserted = yield* Queue.take(events);
      expect(upserted.type === "upserted" && upserted.issues.map((issue) => issue.id)).toEqual([
        "iss_231",
        "iss_5",
      ]);
      expect(yield* Queue.take(events)).toEqual({ type: "removed", issueIds: ["iss_6"] });
      expect(issueRequests(linear.requests).map((request) => request.variables)).toEqual([
        {
          first: 100,
          after: null,
          filter: { updatedAt: { gte: at(230) } },
          includeArchived: true,
        },
      ]);
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect(
    "serves the stored copy after a restart and offline, then catches up by difference",
    () => {
      const linear = fakeLinear(12);
      const firstRun = Effect.gen(function* () {
        const events = yield* subscribe();
        expect((yield* Queue.take(events)).type).toBe("snapshot");
      }).pipe(Effect.scoped, Effect.provide(LinearWorkspaces.layer));
      return Effect.gen(function* () {
        yield* firstRun;
        linear.state.online = false;
        linear.requests.length = 0;

        // The server restarts with Linear out of reach.
        yield* Effect.gen(function* () {
          const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
          const events = yield* subscribe();
          const snapshot = yield* Queue.take(events);
          expect(snapshot.type === "snapshot" && snapshot.issues.length).toBe(12);
          let status = yield* Queue.take(events);
          while (status.type === "status" && status.status.failure === null) {
            status = yield* Queue.take(events);
          }
          expect(status).toMatchObject({
            type: "status",
            status: { syncedAt: expect.any(String), failure: { reason: "failed" } },
          });

          linear.state.online = true;
          linear.issues.set("iss_3", { ...issueNode(3, 100), title: "Changed while away" });
          yield* workspaces.refresh(null);
          const changed = yield* Queue.take(events);
          expect(changed.type === "upserted" && changed.issues.map((issue) => issue.title)).toEqual(
            ["Changed while away"],
          );
          expect(yield* Queue.take(events)).toMatchObject({
            type: "status",
            status: { failure: null },
          });
          // The copy was picked up where it stopped: no full read of the issues.
          expect(
            issueRequests(linear.requests).every((request) => request.variables.filter !== null),
          ).toBe(true);
        }).pipe(Effect.scoped, Effect.provide(LinearWorkspaces.layer));
      }).pipe(Effect.provide(linear.layer));
    },
  );

  it.effect(
    "refreshes every 30 seconds while watched, and rereads all when the count drifts",
    () => {
      const linear = fakeLinear(5);
      return Effect.gen(function* () {
        const events = yield* subscribe();
        expect((yield* Queue.take(events)).type).toBe("snapshot");
        expect((yield* Queue.take(events)).type).toBe("status");

        linear.issues.set("iss_2", { ...issueNode(2, 50), title: "Edited" });
        // Lets the refresh loop reach its wait before the clock moves.
        for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
        yield* TestClock.adjust("30 seconds");
        const upserted = yield* Queue.take(events);
        expect(upserted.type === "upserted" && upserted.issues.map((issue) => issue.id)).toEqual([
          "iss_2",
        ]);

        // Deleted for good: no change list shows it, but Linear's count no longer matches.
        linear.issues.delete("iss_4");
        for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
        yield* TestClock.adjust("5 minutes");
        const snapshot = yield* Queue.take(events);
        expect(snapshot.type === "snapshot" && snapshot.issues.map((issue) => issue.id)).toEqual([
          "iss_1",
          "iss_3",
          "iss_5",
          "iss_2",
        ]);
      }).pipe(
        Effect.scoped,
        Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
      );
    },
  );

  it.effect("picks up following and unfollowing on the next workspace read", () => {
    const linear = fakeLinear(3);
    linear.followed.add("iss_1");
    return Effect.gen(function* () {
      const events = yield* subscribe();
      const snapshot = yield* Queue.take(events);
      expect(
        snapshot.type === "snapshot" &&
          snapshot.issues.map((issue) => [issue.id, issue.subscribed]),
      ).toEqual([
        ["iss_1", true],
        ["iss_2", false],
        ["iss_3", false],
      ]);
      expect((yield* Queue.take(events)).type).toBe("status");

      // Following leaves updatedAt alone: no change list carries it, the workspace read does.
      linear.followed.delete("iss_1");
      linear.followed.add("iss_2");
      for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
      yield* TestClock.adjust("5 minutes");
      const upserted = yield* Queue.take(events);
      expect(
        upserted.type === "upserted" &&
          upserted.issues.map((issue) => [issue.id, issue.subscribed]),
      ).toEqual([
        ["iss_1", false],
        ["iss_2", true],
      ]);
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("keeps `subscribed` as it was when only the followed issues cannot be read", () => {
    const linear = fakeLinear(3);
    linear.followed.add("iss_1");
    return Effect.gen(function* () {
      const events = yield* subscribe();
      const snapshot = yield* Queue.take(events);
      expect(
        snapshot.type === "snapshot" &&
          snapshot.issues.find((issue) => issue.id === "iss_1")?.subscribed,
      ).toBe(true);
      expect((yield* Queue.take(events)).type).toBe("status");

      linear.state.subscribedFails = true;
      linear.followed.delete("iss_1");
      linear.state.viewName = "Urgent issues";
      for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
      yield* TestClock.adjust("5 minutes");

      // The rest of the workspace is read, with no failure and no change to iss_1.
      const workspace = yield* Queue.take(events);
      expect(workspace.type === "workspace" && workspace.workspace.views[0]?.name).toBe(
        "Urgent issues",
      );
      expect(yield* Queue.size(events)).toBe(0);
      const again = yield* Queue.take(yield* subscribe());
      expect(
        again.type === "snapshot" && again.issues.find((issue) => issue.id === "iss_1")?.subscribed,
      ).toBe(true);
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("asks Linear for a view's issues once per view and 30 seconds", () => {
    const linear = fakeLinear(6);
    const viewCalls = () =>
      linear.requests.filter((request) => request.operation === "YunooWorkspaceViewIssues").length;
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      // Two clients at once, then a third right after: one call to Linear.
      const [first, second] = yield* Effect.all(
        [
          workspaces.viewIssueIds(null, "view_urgent"),
          workspaces.viewIssueIds(null, "view_urgent"),
        ],
        { concurrency: "unbounded" },
      );
      expect(first).toEqual({ issueIds: ["iss_1", "iss_6"] });
      expect(second).toEqual(first);
      yield* workspaces.viewIssueIds(null, "view_urgent");
      expect(viewCalls()).toBe(1);

      // Thirty seconds on, Linear is asked again and the answer follows it.
      linear.issues.set("iss_2", { ...issueNode(2), priority: 1 });
      yield* TestClock.adjust("30 seconds");
      expect(yield* workspaces.viewIssueIds(null, "view_urgent")).toEqual({
        issueIds: ["iss_1", "iss_2", "iss_6"],
      });
      expect(viewCalls()).toBe(2);

      const missing = yield* workspaces.viewIssueIds(null, "view_gone").pipe(Effect.exit);
      expect(Exit.isFailure(missing) && JSON.stringify(missing.cause)).toContain("failed");

      linear.state.connected = false;
      yield* TestClock.adjust("30 seconds");
      const disconnected = yield* workspaces.viewIssueIds(null, "view_urgent").pipe(Effect.exit);
      expect(Exit.isFailure(disconnected) && JSON.stringify(disconnected.cause)).toContain(
        "not-connected",
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("asks Linear again for a view once the copy's issues change, within 30 seconds", () => {
    const linear = fakeLinear(6);
    const viewCalls = () =>
      linear.requests.filter((request) => request.operation === "YunooWorkspaceViewIssues").length;
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const events = yield* subscribe();
      expect((yield* Queue.take(events)).type).toBe("snapshot");
      expect((yield* Queue.take(events)).type).toBe("status");
      expect(yield* workspaces.viewIssueIds(null, "view_urgent")).toEqual({
        issueIds: ["iss_1", "iss_6"],
      });

      // An issue enters the view: the copy gets it, and the client's next ask must see it too.
      linear.issues.set("iss_2", { ...issueNode(2, 50), priority: 1 });
      yield* workspaces.refresh(null);
      expect((yield* Queue.take(events)).type).toBe("upserted");
      expect(yield* workspaces.viewIssueIds(null, "view_urgent")).toEqual({
        issueIds: ["iss_1", "iss_2", "iss_6"],
      });
      expect(viewCalls()).toBe(2);
      // Nothing changed since: the answer is reused.
      yield* workspaces.viewIssueIds(null, "view_urgent");
      expect(viewCalls()).toBe(2);
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("fails a first read Linear refuses, and lists no account without a key", () => {
    const linear = fakeLinear(1);
    linear.state.online = false;
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const refused = yield* workspaces.events(null).pipe(Stream.runHead, Effect.exit);
      expect(Exit.isFailure(refused) && JSON.stringify(refused.cause)).toContain("failed");

      linear.state.connected = false;
      expect(yield* workspaces.list).toEqual({ workspaces: [] });
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("shows a write at once, then Linear's answer, and stores the answer", () => {
    const linear = fakeLinear(3);
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const events = yield* subscribe();
      yield* Queue.take(events);
      yield* Queue.take(events);

      yield* workspaces.updateIssues(null, ["iss_2"], { stateId: "st_done", priority: 1 });

      const shown = yield* Queue.take(events);
      expect(shown.type === "upserted" && shown.issues).toEqual([
        expect.objectContaining({ id: "iss_2", stateId: "st_done", priority: 1, updatedAt: at(2) }),
      ]);
      const answered = yield* Queue.take(events);
      expect(answered.type === "upserted" && answered.issues).toEqual([
        expect.objectContaining({
          id: "iss_2",
          stateId: "st_done",
          priority: 1,
          updatedAt: at(1001),
        }),
      ]);
      // Only what changes goes to Linear.
      const writes = linear.requests.filter(
        (request) => request.operation === "YunooIssueBatchUpdate",
      );
      expect(writes.map((request) => [request.variables.ids, request.variables.input])).toEqual([
        [["iss_2"], { stateId: "st_done", priority: 1 }],
      ]);
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("puts the issues back as they were when Linear refuses the write", () => {
    const linear = fakeLinear(3);
    linear.state.writeFails = true;
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const events = yield* subscribe();
      const snapshot = yield* Queue.take(events);
      yield* Queue.take(events);
      const before = snapshot.type === "snapshot" ? snapshot.issues : [];

      const exit = yield* Effect.exit(
        workspaces.updateIssues(null, ["iss_1", "iss_3"], { removedLabelIds: ["lbl_bug"] }),
      );
      expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain("failed");

      const shown = yield* Queue.take(events);
      expect(shown.type === "upserted" && shown.issues.map((issue) => issue.labelIds)).toEqual([
        [],
        [],
      ]);
      const reverted = yield* Queue.take(events);
      expect(reverted.type === "upserted" && reverted.issues).toEqual(
        before.filter((issue) => issue.id !== "iss_2"),
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("changes a selection 50 issues a call, adding and removing labels", () => {
    const linear = fakeLinear(120);
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const events = yield* subscribe();
      yield* Queue.take(events);
      yield* Queue.take(events);
      const ids = [...linear.issues.keys()];

      yield* workspaces.updateIssues(null, ids, {
        addedLabelIds: ["lbl_ui"],
        removedLabelIds: ["lbl_bug"],
      });

      const writes = linear.requests.filter(
        (request) => request.operation === "YunooIssueBatchUpdate",
      );
      expect(writes.map((request) => request.variables.ids?.length)).toEqual([50, 50, 20]);
      expect(writes[0]?.variables.input).toEqual({
        addedLabelIds: ["lbl_ui"],
        removedLabelIds: ["lbl_bug"],
      });
      yield* Queue.take(events);
      const answered = yield* Queue.take(events);
      expect(answered.type === "upserted" && answered.issues).toHaveLength(120);
      expect(
        new Set(
          answered.type === "upserted" ? answered.issues.map((issue) => issue.labelIds.join()) : [],
        ),
      ).toEqual(new Set(["lbl_ui"]));
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });
});

describe("linearIssueWrite", () => {
  const team = (id: string) => ({
    id,
    key: id.toUpperCase(),
    name: id,
    icon: null,
    color: null,
    cyclesEnabled: false,
    triageEnabled: false,
  });
  const state = (id: string, teamId: string, name: string, type: string, position: number) => ({
    id,
    teamId,
    name,
    type,
    color: "#999",
    position,
  });
  const workspace: LinearWorkspace = {
    organization: ORGANIZATION,
    viewerId: "usr_ada",
    teams: [team("eng"), team("ops")],
    states: [
      state("eng_todo", "eng", "Todo", "unstarted", 0),
      state("eng_review", "eng", "In Review", "started", 2),
      state("ops_todo", "ops", "Todo", "unstarted", 0),
      state("ops_doing", "ops", "Doing", "started", 1),
    ],
    labels: [
      { id: "ops_only", name: "Ops", color: "#000", teamId: "ops", parentId: null, isGroup: false },
    ],
    users: [],
    projectStatuses: [],
    projects: [],
    milestones: [
      { id: "ms_1", projectId: "prj_b", name: "M1", targetDate: null, progress: 0, sortOrder: 0 },
    ],
    cycles: [],
    views: [],
    favorites: [],
    viewPreferences: [],
  };
  const issue = {
    ...issueNode(1),
    teamId: "eng",
    stateId: "eng_todo",
    assigneeId: null,
    creatorId: null,
    projectId: "prj_a",
    projectMilestoneId: "ms_0",
    cycleId: null,
    parentId: null,
    subscribed: false,
  };

  it("reads another team's status as the issue team's of the same name, else of its type", () => {
    expect(LinearWorkspaces.linearIssueWrite(issue, { stateId: "ops_todo" }, workspace)).toEqual(
      {},
    );
    expect(LinearWorkspaces.linearIssueWrite(issue, { stateId: "ops_doing" }, workspace)).toEqual({
      stateId: "eng_review",
    });
  });

  it("moves to a milestone's project, and leaves the old project's milestone behind", () => {
    expect(
      LinearWorkspaces.linearIssueWrite(issue, { projectMilestoneId: "ms_1" }, workspace),
    ).toEqual({ projectId: "prj_b", projectMilestoneId: "ms_1" });
    expect(LinearWorkspaces.linearIssueWrite(issue, { projectId: null }, workspace)).toEqual({
      projectId: null,
      projectMilestoneId: null,
    });
  });

  it("leaves out a label of another team", () => {
    expect(
      LinearWorkspaces.linearIssueWrite(issue, { addedLabelIds: ["ops_only"] }, workspace),
    ).toEqual({});
  });
});
