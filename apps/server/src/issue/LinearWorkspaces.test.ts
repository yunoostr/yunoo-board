import { describe, expect, it } from "@effect/vitest";
import {
  IssueTrackerAccountId,
  IssueTrackerKind,
  type LinearWorkspace,
  type LinearWorkspaceEvent,
} from "@yunoo/contracts";
import type { StandaloneIssueTrackerApi } from "@yunoo/source-control-core/server/IssueTracker";
import * as IssueTrackerHost from "@yunoo/source-control-core/server/IssueTrackerHost";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as IssueTrackerBindings from "../persistence/IssueTrackerBindings.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as IssueTrackerConnections from "./IssueTrackerConnections.ts";
import * as IssueTrackerRegistry from "./IssueTrackerRegistry.ts";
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
    readonly sortOrder?: number;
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
    projects: [] as Array<{ readonly id: string; readonly name: string; readonly url: string }>,
    online: true,
    /** When Linear takes requests again, in epoch milliseconds; null while it takes them. */
    limitedUntil: null as number | null,
    key: "lin_api_test",
    connected: true,
    /** Linear refuses to list the issues the viewer follows. */
    subscribedFails: false,
    viewName: "Urgent",
    /** How many writes Linear takes before it refuses the rest. */
    writesTaken: Number.POSITIVE_INFINITY,
    /** Writes so far. */
    writeCalls: 0,
    /** Linear answers a write without this many of its issues. */
    writeDrops: 0,
    /** When Linear last wrote, as seconds into the fake's clock. */
    writtenAt: 1000,
  };
  /** The issues the key's own user follows. */
  const followed = new Set<string>();
  /** Requests of an operation wait here: `entered` once one arrives, until `release`. */
  const gates = new Map<
    string,
    { readonly entered: Deferred.Deferred<void>; readonly release: Deferred.Deferred<void> }
  >();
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
              {
                id: "lbl_ops",
                name: "Ops",
                color: "#00f",
                isGroup: false,
                team: { id: "team_ops" },
                parent: null,
              },
              {
                id: "lbl_area",
                name: "Area",
                color: "#00f",
                isGroup: true,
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
              { id: "usr_gone", name: "Gone", displayName: "gone", avatarUrl: null, active: false },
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
        return {
          projects: {
            nodes: state.projects.map((project) => ({
              ...project,
              icon: null,
              color: "#00f",
              status: { id: "ps_started" },
              priority: 0,
              lead: { id: "usr_ada" },
              teams: { nodes: [{ id: "team_eng" }] },
              startDate: null,
              targetDate: null,
              progress: 0.5,
              sortOrder: 1,
            })),
            pageInfo: PAGE,
          },
        };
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
        if (state.writeCalls++ >= state.writesTaken) return undefined;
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
            ...(input.sortOrder === undefined ? {} : { sortOrder: input.sortOrder }),
          };
          issues.set(id, next);
          return [next];
        });
        return {
          issueBatchUpdate: {
            success: true,
            issues: written.slice(0, written.length - state.writeDrops),
          },
        };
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
      Effect.gen(function* () {
        const body = request.body;
        const text = body._tag === "Uint8Array" ? new TextDecoder().decode(body.body) : "{}";
        const parsed = JSON.parse(text) as { query: string; variables: IssuesVariables };
        const operation = /^(?:query|mutation) (\w+)/.exec(parsed.query)?.[1] ?? "?";
        requests.push({ operation, variables: parsed.variables });
        const gate = gates.get(operation);
        if (gate !== undefined) {
          yield* Deferred.succeed(gate.entered, undefined);
          yield* Deferred.await(gate.release);
        }
        if (state.limitedUntil !== null) {
          return HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify({ errors: [{ message: "Rate limited" }] }), {
              status: 429,
              headers: {
                "content-type": "application/json",
                "x-ratelimit-requests-reset": String(state.limitedUntil),
              },
            }),
          );
        }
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
            state.connected ? Option.some({ token: state.key, fields: {} }) : Option.none(),
          ),
      },
    }),
  );
  const layer = Layer.mergeAll(
    IssueTrackerBindings.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)),
    http,
    host,
  );
  return { issues, state, followed, requests, gates, layer };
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

/** The copy's first snapshot and status taken, so the next events are the test's own. */
const subscribeReady = Effect.fn(function* () {
  const events = yield* subscribe();
  yield* Queue.take(events);
  yield* Queue.take(events);
  return events;
});

/** Holds an operation's requests until the test releases them. */
const hold = (linear: ReturnType<typeof fakeLinear>, operation: string) =>
  Effect.gen(function* () {
    const gate = {
      entered: yield* Deferred.make<void>(),
      release: yield* Deferred.make<void>(),
    };
    linear.gates.set(operation, gate);
    return gate;
  });

const upserted = (event: LinearWorkspaceEvent) => (event.type === "upserted" ? event.issues : []);

const failureDetail = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? JSON.stringify(exit.cause) : "succeeded";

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

  it.effect("names the issues and projects of links from the stored copy alone", () => {
    const linear = fakeLinear(3);
    const projectId = "4f2a9c1b7d3e";
    linear.state.projects.push({
      id: "prj_launch",
      name: "Spring launch",
      url: `https://linear.app/acme/project/spring-launch-${projectId}`,
    });
    const issue = (key: string, workspace = "acme") => ({ workspace, type: "issue", key }) as const;
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      expect(yield* workspaces.lookup([issue("ENG-2")])).toEqual({
        connected: true,
        entries: [null],
      });
      expect(linear.requests).toHaveLength(0);

      yield* Effect.scoped(subscribeReady());
      const asked = linear.requests.length;
      const { connected, entries } = yield* workspaces.lookup([
        issue("ENG-2"),
        issue("ENG-99"),
        // Team keys repeat across workspaces: another workspace's ENG-2 is not this one.
        issue("ENG-2", "elsewhere"),
        { workspace: "ACME", type: "project", key: projectId },
        issue("' OR 1=1 --"),
        issue("ENG-2"),
      ]);
      expect(connected).toBe(true);
      const named = {
        title: "Synthetic issue 2",
        status: { name: "Todo", type: "unstarted", color: "#999" },
        person: "ada",
        project: null,
      };
      expect(entries).toEqual([
        named,
        null,
        null,
        {
          title: "Spring launch",
          status: { name: "In Progress", type: "started", color: "#00f" },
          person: "ada",
          project: null,
        },
        null,
        named,
      ]);
      expect(linear.requests).toHaveLength(asked);

      // An unreadable issue leaves only its own link unnamed.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE linear_workspace_issues SET issue_json = '{' WHERE issue_id = 'iss_1'`;
      yield* sql`
        UPDATE linear_workspace_issues SET issue_json = json_set(issue_json, '$.priority', 'high')
        WHERE issue_id = 'iss_3'
      `;
      const partly = yield* workspaces.lookup([issue("ENG-1"), issue("ENG-3"), issue("ENG-2")]);
      expect(partly.entries).toEqual([null, null, named]);

      linear.state.connected = false;
      expect(yield* workspaces.lookup([issue("ENG-2")])).toEqual({
        connected: false,
        entries: [null],
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("names each link from the account of its own workspace", () => {
    const linear = fakeLinear(2);
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const bindings = yield* IssueTrackerBindings.IssueTrackerBindingsRepository;
      const sql = yield* SqlClient.SqlClient;
      yield* Effect.scoped(subscribeReady());
      const accountId = IssueTrackerAccountId.make("second");
      yield* bindings.addAccount({
        accountId,
        tracker: IssueTrackerKind.make("linear"),
        createdAt: "2026-01-01T00:00:00.000Z",
      });
      // The second account's workspace, with the same team key and issue numbers.
      yield* sql`
        INSERT INTO linear_workspaces
        SELECT ${accountId}, json_set(workspace_json, '$.organization.urlKey', 'bakery'), cursor, synced_at
        FROM linear_workspaces
      `;
      yield* sql`
        INSERT INTO linear_workspace_issues
        SELECT ${accountId}, issue_id, json_set(issue_json, '$.title', 'Bakery ' || issue_id)
        FROM linear_workspace_issues
      `;
      const issue = (workspace: string, key: string) =>
        ({ workspace, type: "issue", key }) as const;
      const { entries } = yield* workspaces.lookup([
        issue("bakery", "ENG-1"),
        issue("acme", "ENG-1"),
        issue("bakery", "ENG-2"),
        issue("elsewhere", "ENG-1"),
      ]);
      expect(entries.map((entry) => entry?.title ?? null)).toEqual([
        "Bakery iss_1",
        "Synthetic issue 1",
        "Bakery iss_2",
        null,
      ]);
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect(
    "finds issues by number and by title in every stored copy, without a read per search",
    () => {
      const linear = fakeLinear(12);
      linear.issues.set("iss_3", { ...issueNode(3), title: "Réparer le four" });
      linear.issues.set("iss_4", { ...issueNode(4), title: "Allumer le four de 12 h" });
      return Effect.gen(function* () {
        const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
        const bindings = yield* IssueTrackerBindings.IssueTrackerBindingsRepository;
        const sql = yield* SqlClient.SqlClient;
        const search = (query: string, limit = 5) =>
          workspaces
            .searchIssues({ query, limit })
            .pipe(Effect.map((found) => found.issues.map((issue) => issue.identifier)));
        yield* Effect.scoped(subscribeReady());
        const asked = linear.requests.length;
        expect(yield* search("")).toEqual(["ENG-12", "ENG-11", "ENG-10", "ENG-9", "ENG-8"]);
        expect(yield* search("12")).toEqual(["ENG-12", "ENG-4"]);
        expect(yield* search("1", 3)).toEqual(["ENG-1", "ENG-12", "ENG-11"]);
        expect(yield* search("eng-3")).toEqual(["ENG-3"]);
        expect(yield* search("REPARER")).toEqual(["ENG-3"]);
        expect(yield* search("%")).toEqual([]);
        expect((yield* workspaces.searchIssues({ query: "3", limit: 1 })).issues).toEqual([
          {
            identifier: "ENG-3",
            title: "Réparer le four",
            url: "https://linear.app/acme/issue/ENG-3",
            status: { name: "Todo", type: "unstarted", color: "#999" },
          },
        ]);

        expect(linear.requests).toHaveLength(asked);

        // Only the rows below count: nothing read from Linear rewrites them.
        linear.state.online = false;
        // A second account of the same workspace, holding one issue the first does not.
        const accountId = IssueTrackerAccountId.make("second");
        yield* bindings.addAccount({
          accountId,
          tracker: IssueTrackerKind.make("linear"),
          createdAt: "2026-01-01T00:00:00.000Z",
        });
        yield* sql`
        INSERT INTO linear_workspaces
        SELECT ${accountId}, workspace_json, cursor, synced_at FROM linear_workspaces
      `;
        yield* sql`
        INSERT INTO linear_workspace_issues
        SELECT ${accountId}, issue_id, issue_json FROM linear_workspace_issues
      `;
        yield* sql`
        UPDATE linear_workspace_issues
        SET issue_json = json_set(issue_json, '$.identifier', 'OPS-3',
          '$.url', 'https://linear.app/acme/issue/OPS-3')
        WHERE account_key = ${accountId} AND issue_id = 'iss_3'
      `;
        expect(yield* search("four")).toEqual(["ENG-4", "ENG-3", "OPS-3"]);

        // The copy that changed last is shown, whichever account comes first.
        yield* sql`
        UPDATE linear_workspace_issues
        SET issue_json = json_set(issue_json, '$.title', 'Four neuf', '$.updatedAt', '2027-01-01T00:00:00.000Z')
        WHERE account_key = ${accountId} AND issue_id = 'iss_4'
      `;
        expect(
          (yield* workspaces.searchIssues({ query: "four", limit: 5 })).issues.map(
            (issue) => issue.title,
          ),
        ).toEqual(["Four neuf", "Réparer le four", "Réparer le four"]);

        // An unreadable issue hides itself alone, whether its text or its shape is wrong.
        yield* sql`DELETE FROM linear_workspaces WHERE account_key = ${accountId}`;
        yield* sql`
        UPDATE linear_workspace_issues SET issue_json = '{' WHERE account_key = '' AND issue_id = 'iss_12'
      `;
        yield* sql`
        UPDATE linear_workspace_issues SET issue_json = json_set(issue_json, '$.priority', 'high')
        WHERE account_key = '' AND issue_id = 'iss_11'
      `;
        yield* bindings.removeAccount({ tracker: IssueTrackerKind.make("linear"), accountId });
        expect(yield* search("1")).toEqual(["ENG-1", "ENG-10", "ENG-4"]);

        linear.state.connected = false;
        expect(yield* workspaces.searchIssues({ query: "four", limit: 5 })).toEqual({
          hasCopy: false,
          isReading: false,
          issues: [],
        });
      }).pipe(
        Effect.scoped,
        Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
      );
    },
  );

  it.effect("reads an account without a copy once, for every search that waits on it", () => {
    const linear = fakeLinear(3);
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const gate = yield* hold(linear, "YunooWorkspaceIssues");
      const reading = { hasCopy: false, isReading: true, issues: [] };
      expect(yield* workspaces.searchIssues({ query: "", limit: 5 })).toEqual(reading);
      const waiting = yield* Effect.forEach(["3", "eng-3"], (query) =>
        workspaces.searchIssues({ query, limit: 5, waitForCopies: true }).pipe(Effect.forkScoped),
      );
      yield* Deferred.await(gate.entered);
      expect(yield* workspaces.searchIssues({ query: "eng", limit: 5 })).toEqual(reading);
      yield* Deferred.succeed(gate.release, undefined);
      for (const fiber of waiting) {
        expect(yield* Fiber.join(fiber)).toMatchObject({
          hasCopy: true,
          isReading: false,
          issues: [{ identifier: "ENG-3" }],
        });
      }
      const reads = linear.requests.filter(({ operation }) => operation === "YunooWorkspaceIssues");
      expect(reads).toHaveLength(1);
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect(
    "finds nothing when Linear refuses the first read, and leaves the next to the refresh",
    () => {
      const linear = fakeLinear(3);
      linear.state.online = false;
      return Effect.gen(function* () {
        const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
        const search = workspaces.searchIssues({ query: "3", limit: 5, waitForCopies: true });
        const nothing = { hasCopy: false, isReading: false, issues: [] };
        expect(yield* search).toEqual(nothing);
        const asked = linear.requests.length;
        expect(yield* search).toEqual(nothing);
        expect(linear.requests).toHaveLength(asked);

        linear.state.online = true;
        yield* TestClock.adjust("31 seconds");
        expect((yield* search).issues).toHaveLength(1);
      }).pipe(
        Effect.scoped,
        Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
      );
    },
  );

  it.effect("asks Linear nothing before the time its refusal gives, for # and for the page", () => {
    const linear = fakeLinear(3);
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const search = workspaces.searchIssues({ query: "3", limit: 5, waitForCopies: true });
      const retryAt = (yield* Clock.currentTimeMillis) + 60 * 60_000;
      linear.state.limitedUntil = retryAt;
      expect((yield* search).hasCopy).toBe(false);
      const asked = linear.requests.length;
      expect(asked).toBeGreaterThan(0);

      // Half an hour with someone searching, then long enough for the copy to leave memory.
      for (let minute = 0; minute < 30; minute++) {
        yield* TestClock.adjust("1 minute");
        if (minute % 2 === 0) yield* search;
      }
      yield* TestClock.adjust("20 minutes");
      expect(yield* workspaces.searchIssues({ query: "3", limit: 5 })).toEqual({
        hasCopy: false,
        isReading: false,
        issues: [],
      });
      const page = yield* workspaces.events(null).pipe(Stream.runHead, Effect.flip);
      expect([page.reason, page.retryAt]).toEqual(["rate-limited", retryAt]);
      expect(linear.requests).toHaveLength(asked);

      linear.state.limitedUntil = null;
      yield* TestClock.adjust("11 minutes");
      expect((yield* search).issues).toHaveLength(1);
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect(
    "keeps a stored copy without asking Linear while it is refused, until a new key",
    () => {
      const linear = fakeLinear(3);
      return Effect.gen(function* () {
        const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
        yield* Effect.scoped(subscribeReady());
        linear.state.limitedUntil = (yield* Clock.currentTimeMillis) + 60 * 60_000;
        yield* TestClock.adjust("31 seconds");
        const asked = linear.requests.length;
        yield* TestClock.adjust("5 minutes");

        const head = yield* workspaces.events(null).pipe(Stream.take(2), Stream.runCollect);
        expect(head).toMatchObject([
          { type: "snapshot" },
          { type: "status", status: { failure: { reason: "rate-limited" } } },
        ]);
        yield* TestClock.adjust("5 minutes");
        expect(linear.requests).toHaveLength(asked);

        linear.state.limitedUntil = null;
        linear.state.key = "lin_api_other";
        yield* Effect.scoped(subscribeReady());
        yield* TestClock.adjust("1 second");
        expect(linear.requests.length).toBeGreaterThan(asked);
      }).pipe(
        Effect.scoped,
        Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
      );
    },
  );

  it.effect("reads an open page with a new key at once, not when the old key's wait ends", () => {
    const linear = fakeLinear(3);
    const tracker = {
      kind: LinearWorkspaces.LINEAR,
      standalone: {
        tracker: LinearWorkspaces.LINEAR,
        host: "linear.app",
        credential: { label: "API key", helpUrl: null },
      },
      probeCredential: () => Effect.succeed({ account: "ada", scopes: [] }),
    } as unknown as StandaloneIssueTrackerApi;
    const connections = IssueTrackerConnections.layer.pipe(
      Layer.provide([
        Layer.succeed(
          IssueTrackerRegistry.IssueTrackerRegistry,
          IssueTrackerRegistry.fromTrackers([tracker]),
        ),
        Layer.mock(ServerSecretStore.ServerSecretStore)({
          get: () => Effect.succeedNone,
          set: (_name, value) =>
            Effect.sync(() => void (linear.state.key = new TextDecoder().decode(value))),
        }),
        Layer.succeed(
          SecureRandom.SecureRandom,
          SecureRandom.make((size) => new Uint8Array(size)),
        ),
      ]),
    );
    return Effect.gen(function* () {
      const settings = yield* IssueTrackerConnections.IssueTrackerConnections;
      const page = yield* subscribeReady();
      linear.state.limitedUntil = (yield* Clock.currentTimeMillis) + 60 * 60_000;
      yield* TestClock.adjust("31 seconds");
      expect(yield* Queue.take(page)).toMatchObject({
        type: "status",
        status: { failure: { reason: "rate-limited" } },
      });
      const asked = linear.requests.length;

      linear.state.limitedUntil = null;
      yield* settings.connect({ tracker: LinearWorkspaces.LINEAR, token: "lin_api_other" });
      // The clock stands still: only the new key can have ended the wait.
      expect(yield* Queue.take(page)).toMatchObject({ type: "status", status: { failure: null } });
      expect(linear.requests.length).toBeGreaterThan(asked);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        connections.pipe(
          Layer.provideMerge(LinearWorkspaces.layer),
          Layer.provideMerge(linear.layer),
        ),
      ),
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
    linear.state.writesTaken = 0;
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

  it.effect("takes a write back when its caller leaves while Linear answers", () => {
    const linear = fakeLinear(2);
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const events = yield* subscribeReady();
      const gate = yield* hold(linear, "YunooIssueBatchUpdate");

      const fiber = yield* workspaces
        .updateIssues(null, ["iss_1"], { stateId: "st_done" })
        .pipe(Effect.forkChild);
      yield* Deferred.await(gate.entered);
      expect(upserted(yield* Queue.take(events))).toEqual([
        expect.objectContaining({ id: "iss_1", stateId: "st_done" }),
      ]);
      yield* Fiber.interrupt(fiber);

      expect(upserted(yield* Queue.take(events))).toEqual([
        expect.objectContaining({ id: "iss_1", stateId: "st_todo", updatedAt: at(1) }),
      ]);
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("keeps what Linear took and says how many issues did not change", () => {
    const linear = fakeLinear(60);
    linear.state.writesTaken = 1;
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const events = yield* subscribeReady();

      const exit = yield* Effect.exit(
        workspaces.updateIssues(null, [...linear.issues.keys()], { stateId: "st_done" }),
      );
      expect(failureDetail(exit)).toContain("50 of 60 issues changed; the other 10 did not.");

      yield* Queue.take(events);
      const settled = upserted(yield* Queue.take(events));
      expect(settled.filter((issue) => issue.stateId === "st_done")).toHaveLength(50);
      expect(
        settled.filter((issue) => issue.stateId !== "st_done").map((issue) => issue.id),
      ).toEqual([...linear.issues.keys()].slice(50));
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("takes back what Linear refused even when the server cannot store the rest", () => {
    const linear = fakeLinear(60);
    linear.state.writesTaken = 1;
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const events = yield* subscribeReady();
      yield* (yield* SqlClient.SqlClient)`DROP TABLE linear_workspace_issues`;

      const exit = yield* Effect.exit(
        workspaces.updateIssues(null, [...linear.issues.keys()], { stateId: "st_done" }),
      );
      expect(failureDetail(exit)).toContain("50 of 60 issues changed");
      yield* Queue.take(events);
      const settled = upserted(yield* Queue.take(events));
      expect(settled.filter((issue) => issue.stateId !== "st_done")).toHaveLength(10);
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("fails when Linear answers without some issues, or a label cannot apply", () => {
    const linear = fakeLinear(2);
    linear.state.writeDrops = 1;
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      yield* subscribeReady();

      const short = yield* Effect.exit(
        workspaces.updateIssues(null, ["iss_1", "iss_2"], { stateId: "st_done" }),
      );
      expect(failureDetail(short)).toContain("Linear left 1 of 2 issues unchanged.");

      // A label of another team: nothing to send, and the caller is told.
      const other = yield* Effect.exit(
        workspaces.updateIssues(null, ["iss_1"], { addedLabelIds: ["lbl_ops"] }),
      );
      expect(failureDetail(other)).toContain("1 of 1 issues were left unchanged");
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("refuses a change naming what the copy does not have, before showing it", () => {
    const linear = fakeLinear(1);
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const events = yield* subscribeReady();
      const refused = (change: Parameters<typeof workspaces.updateIssues>[2]) =>
        workspaces
          .updateIssues(null, ["iss_1"], change)
          .pipe(Effect.exit, Effect.map(failureDetail));

      expect(yield* refused({ addedLabelIds: ["lbl_area"] })).toContain("label group");
      expect(yield* refused({ assigneeId: "usr_gone" })).toContain("not an active member");
      expect(yield* refused({ assigneeId: "usr_nobody" })).toContain("not an active member");
      expect(yield* refused({ projectId: "prj_nowhere" })).toContain("project is not");
      expect(yield* refused({ projectMilestoneId: "ms_nowhere" })).toContain("milestone is not");
      expect(yield* refused({ stateId: "st_nowhere" })).toContain("status is not");
      // Refused by the server before Linear heard of it, which the client says apart.
      expect(yield* refused({ stateId: "st_nowhere" })).toContain('"reason":"invalid"');
      expect(yield* Queue.poll(events)).toEqual(Option.none());
      expect(linear.state.writeCalls).toBe(0);
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("moves an issue in the manual order, as a board drop does", () => {
    const linear = fakeLinear(3);
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const events = yield* subscribeReady();

      yield* workspaces.updateIssues(null, ["iss_3"], { stateId: "st_done", sortOrder: 1.5 });

      expect(upserted(yield* Queue.take(events))).toEqual([
        expect.objectContaining({ id: "iss_3", stateId: "st_done", sortOrder: 1.5 }),
      ]);
      const writes = linear.requests.filter(
        (request) => request.operation === "YunooIssueBatchUpdate",
      );
      expect(writes.map((request) => request.variables.input)).toEqual([
        { stateId: "st_done", sortOrder: 1.5 },
      ]);
      // Where the issue already sits, nothing is sent.
      yield* workspaces.updateIssues(null, ["iss_3"], { sortOrder: 1.5 });
      expect(linear.state.writeCalls).toBe(1);
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("lets a defect during the write through, the issues back as they were", () => {
    const linear = fakeLinear(2);
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const events = yield* subscribeReady();
      const gate = yield* hold(linear, "YunooIssueBatchUpdate");

      const fiber = yield* workspaces
        .updateIssues(null, ["iss_1"], { stateId: "st_done" })
        .pipe(Effect.forkChild);
      yield* Deferred.await(gate.entered);
      yield* Deferred.die(gate.release, new Error("boom"));
      const exit = yield* Fiber.await(fiber);

      expect(
        Exit.isFailure(exit) && exit.cause.reasons.some((reason) => reason._tag === "Die"),
      ).toBe(true);
      expect(failureDetail(exit)).not.toContain("unchanged");
      yield* Queue.take(events);
      expect(upserted(yield* Queue.take(events))).toEqual([
        expect.objectContaining({ id: "iss_1", stateId: "st_todo" }),
      ]);
    }).pipe(
      Effect.scoped,
      Effect.provide(LinearWorkspaces.layer.pipe(Layer.provideMerge(linear.layer))),
    );
  });

  it.effect("waits for a pass reading Linear, then writes over what it read", () => {
    const linear = fakeLinear(2);
    return Effect.gen(function* () {
      const workspaces = yield* LinearWorkspaces.LinearWorkspaces;
      const events = yield* subscribeReady();
      const gate = yield* hold(linear, "YunooWorkspaceIssues");

      // The issue changes in Linear meanwhile; the pass reads it, then the write lands on it.
      linear.issues.set("iss_2", { ...issueNode(2, 500), title: "Renamed" });
      yield* workspaces.refresh(null);
      yield* Deferred.await(gate.entered);
      const fiber = yield* workspaces
        .updateIssues(null, ["iss_2"], { priority: 1 })
        .pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      expect(linear.state.writeCalls).toBe(0);
      linear.gates.delete("YunooWorkspaceIssues");
      yield* Deferred.succeed(gate.release, undefined);
      yield* Fiber.join(fiber);

      expect(upserted(yield* Queue.take(events))).toEqual([
        expect.objectContaining({ id: "iss_2", title: "Renamed", priority: 2 }),
      ]);
      expect(upserted(yield* Queue.take(events))).toEqual([
        expect.objectContaining({ id: "iss_2", title: "Renamed", priority: 1 }),
      ]);
      expect(upserted(yield* Queue.take(events))).toEqual([
        expect.objectContaining({ id: "iss_2", priority: 1, updatedAt: at(1001) }),
      ]);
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

  const plan = (change: Parameters<typeof LinearWorkspaces.linearIssueWrite>[1]) =>
    LinearWorkspaces.linearIssueWrite(issue, change, workspace);

  it("reads another team's status as the issue team's of the same name, else of its type", () => {
    expect(plan({ stateId: "ops_todo" })).toEqual({ write: {}, skipped: false });
    expect(plan({ stateId: "ops_doing" })).toEqual({
      write: { stateId: "eng_review" },
      skipped: false,
    });
  });

  it("moves to a milestone's project, and leaves the old project's milestone behind", () => {
    expect(plan({ projectMilestoneId: "ms_1" })).toEqual({
      write: { projectId: "prj_b", projectMilestoneId: "ms_1" },
      skipped: false,
    });
    expect(plan({ projectId: null })).toEqual({
      write: { projectId: null, projectMilestoneId: null },
      skipped: false,
    });
    // The project the issue is in already: its milestone stays.
    expect(plan({ projectId: "prj_a" })).toEqual({ write: {}, skipped: false });
  });

  it("leaves out a label of another team, and says so", () => {
    expect(plan({ addedLabelIds: ["ops_only"] })).toEqual({ write: {}, skipped: true });
  });
});
