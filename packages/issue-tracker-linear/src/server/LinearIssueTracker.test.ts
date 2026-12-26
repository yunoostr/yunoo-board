import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpClient, HttpClientResponse } from "effect/http";
import { IssueTrackerKind } from "@yunoo/contracts";
import type { StandaloneIssueTrackerApi } from "@yunoo/source-control-core/server/IssueTracker";
import * as IssueTrackerHost from "@yunoo/source-control-core/server/IssueTrackerHost";

import * as LinearApi from "./LinearApi.ts";
import * as LinearIssueTracker from "./LinearIssueTracker.ts";

const user = (id: string, displayName: string) => ({
  id,
  name: displayName,
  displayName,
  email: `${displayName}@acme.test`,
  avatarUrl: null,
});
const ALICE = user("usr_alice", "alice");
const BOB = user("usr_bob", "bob");

const state = (name: string, type: string, position = 0) => ({
  id: `st_${name.toLowerCase().replaceAll(" ", "-")}`,
  name,
  type,
  position,
});

const issue = (
  identifier: string,
  overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> => ({
  id: `iss_${identifier}`,
  identifier,
  number: Number(identifier.split("-")[1]),
  title: `Issue ${identifier}`,
  url: `https://linear.app/acme/issue/${identifier}`,
  description: "body",
  createdAt: "2026-07-01T00:00:00.000Z",
  updatedAt: "2026-07-02T00:00:00.000Z",
  completedAt: null,
  canceledAt: null,
  state: state("In Progress", "started"),
  // The detail query also asks for the team's workflow; a listing ignores it.
  team: {
    key: identifier.split("-")[0],
    states: {
      nodes: [
        state("Canceled", "canceled", 3),
        state("Done", "completed", 2),
        state("In Progress", "started", 1),
        state("Todo", "unstarted", 0),
      ],
    },
  },
  creator: ALICE,
  botActor: null,
  assignee: BOB,
  labels: { nodes: [{ id: "lbl_bug", name: "Bug", color: "#f00" }] },
  // The detail query's own read of every label; a listing ignores it.
  allLabels: { nodes: [{ id: "lbl_bug", name: "Bug", color: "#f00" }] },
  ...overrides,
});

/** An issue as the detail query answers it, with nothing hanging off it. */
const bareDetail = (identifier: string) =>
  issue(identifier, {
    comments: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
    reactions: [],
    attachments: { nodes: [] },
    history: { nodes: [] },
  });

/** Answers each GraphQL document by its operation name, the way Linear would. */
function fakeLinear(
  answers: Record<string, (variables: Record<string, unknown>) => unknown>,
  stored: string | null = "lin_api_stored",
  beforeAnswer?: (operation: string) => Effect.Effect<void>,
) {
  const requests: Array<{
    readonly authorization: string | undefined;
    readonly operation: string;
    readonly query: string;
  }> = [];
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.gen(function* () {
        const body = request.body;
        const text =
          body._tag === "Uint8Array" ? new TextDecoder().decode(body.body) : String(body._tag);
        const parsed = JSON.parse(text) as { query: string; variables: Record<string, unknown> };
        const operation = /^(?:query|mutation) (\w+)/.exec(parsed.query)?.[1] ?? "?";
        requests.push({
          authorization: request.headers.authorization,
          operation,
          query: parsed.query,
        });
        if (beforeAnswer !== undefined) yield* beforeAnswer(operation);
        const answer = answers[operation];
        const answered = answer?.(parsed.variables);
        const response =
          answered instanceof Response
            ? answered
            : answer === undefined
              ? new Response(
                  JSON.stringify({ errors: [{ message: `No answer for ${operation}` }] }),
                  {
                    status: 400,
                    headers: { "content-type": "application/json" },
                  },
                )
              : new Response(JSON.stringify({ data: answered }), {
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
          Effect.succeed(
            Option.map(Option.fromNullishOr(stored), (token) => ({ token, fields: {} })),
          ),
      },
    }),
  );
  // Every optional write is implemented here; the type says so for the calls below.
  const tracker = LinearIssueTracker.make.pipe(
    Effect.map((api) => api as Required<StandaloneIssueTrackerApi>),
    Effect.provide(LinearApi.layer.pipe(Layer.provide(Layer.merge(http, host)))),
  );
  return { tracker, requests };
}

const target = { cwd: "/w/web", host: "linear.app", scope: "ENG" };

describe("LinearIssueTracker", () => {
  it.effect("parses Linear issue links with their workspace and team", () =>
    Effect.gen(function* () {
      const api = yield* fakeLinear({}).tracker;
      for (const suffix of ["", "/issue-title", "/old-title?view=all#comment"]) {
        expect(api.parseIssueUrl(new URL(`https://linear.app/acme/issue/ENG-1${suffix}`))).toEqual({
          host: "linear.app",
          workspace: "acme",
          scope: "ENG",
          key: "ENG-1",
        });
      }
      expect(
        api.parseIssueUrl(new URL("https://linear.app/other-workspace/issue/ENG-1")),
      ).toMatchObject({
        workspace: "other-workspace",
        key: "ENG-1",
      });
      for (const url of [
        "http://linear.app/acme/issue/ENG-1",
        "https://example.com/acme/issue/ENG-1",
        "https://linear.app.example.com/acme/issue/ENG-1",
        "https://linear.app:444/acme/issue/ENG-1",
        "https://linear.app/acme/team/ENG-1",
        "https://linear.app//issue/ENG-1",
        "https://linear.app/acme/issue/",
        "https://linear.app/acme/issue/ENG-0",
        "https://linear.app/acme/issue/eng-1",
        "https://linear.app/acme/issue/ENG-1extra",
      ]) {
        expect(api.parseIssueUrl(new URL(url)), url).toBeNull();
      }
    }),
  );

  it.effect("lists a team's issues as summaries keyed by identifier", () =>
    Effect.gen(function* () {
      const { tracker, requests } = fakeLinear({
        YunooViewer: () => ({
          viewer: ALICE,
          organization: { urlKey: "acme" },
          teams: { nodes: [] },
        }),
        YunooIssues: (variables) => {
          expect(variables.filter).toMatchObject({
            team: { key: { eq: "ENG" } },
            state: { type: { nin: ["completed", "canceled", "duplicate"] } },
            // "Assigned to me" survives an assignee filter: both must hold.
            assignee: { displayName: { eq: "alice" } },
            and: [
              { assignee: { displayName: { eq: "bob" } } },
              { labels: { some: { name: { eq: "Bug" } } } },
            ],
          });
          expect(variables.orderBy).toBe("createdAt");
          return {
            issues: {
              nodes: [
                issue("ENG-2", {
                  state: state("Done", "completed"),
                  completedAt: "2026-07-03T00:00:00.000Z",
                }),
                issue("ENG-1"),
              ],
              pageInfo: { hasNextPage: true, endCursor: "cur_2" },
            },
          };
        },
      });
      const api = yield* tracker;
      expect(api.kind).toBe(IssueTrackerKind.make("linear"));
      expect(api.standalone).toMatchObject({ host: "linear.app", scopeNoun: "team" });

      const page = yield* api.listIssues({
        ...target,
        state: "open",
        involvement: "assigned",
        viewer: "alice",
        labels: ["Bug"],
        assignee: "bob",
        sort: "created",
        limit: 50,
      });
      expect(page.nextCursor).toBe("cur_2");
      expect(page.items.map((item) => [item.key, item.displayKey, item.state])).toEqual([
        ["ENG-2", "ENG-2", { category: "closed", name: "Done", closeReason: "completed" }],
        ["ENG-1", "ENG-1", { category: "open", name: "In Progress" }],
      ]);
      // A listing carries no comment totals, whatever the row's position.
      expect(page.items.map((item) => item.commentCount)).toEqual([0, 0]);
      expect(page.items[0]).toMatchObject({
        closedAt: "2026-07-03T00:00:00.000Z",
        author: { login: "alice", name: "alice" },
        assignees: [{ login: "bob", name: "bob" }],
        labels: [{ name: "Bug", color: "#f00" }],
      });
      // The stored key goes in as-is, not as a bearer token.
      expect(requests.map((request) => request.authorization)).toEqual(["lin_api_stored"]);
      // Rows never show a body, so the listing leaves descriptions to the detail query.
      expect(requests[0]?.query).not.toMatch(/\bdescription\b/);

      // Linear's reset header is an absolute time in epoch milliseconds.
      const resetAt = 4_102_444_800_000;
      const limited = fakeLinear({
        YunooIssues: () =>
          new Response(JSON.stringify({ errors: [{ message: "Rate limited" }] }), {
            status: 429,
            headers: {
              "content-type": "application/json",
              "x-ratelimit-requests-reset": String(resetAt),
            },
          }),
      });
      const refused = yield* Effect.flip(
        (yield* limited.tracker).listIssues({
          ...target,
          state: "open",
          involvement: "all",
          sort: "updated",
          limit: 50,
        }),
      );
      expect([refused.reason, refused.retryAt]).toEqual(["rate-limited", resetAt]);
    }),
  );

  it.effect("says how far Linear's clock is from this one with a page of issues", () =>
    Effect.gen(function* () {
      const { tracker } = fakeLinear({
        YunooIssues: () =>
          Response.json(
            {
              data: {
                issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
              },
            },
            { headers: { date: "Thu, 01 Jan 1970 00:03:00 GMT" } },
          ),
      });
      const page = yield* (yield* tracker).listIssues({
        ...target,
        state: "open",
        involvement: "all",
        sort: "created",
        limit: 50,
      });
      expect(page.clockAhead).toBe(180_000);
    }),
  );

  it.effect("reads an issue with its comments, reactions, history and linked pull requests", () =>
    Effect.gen(function* () {
      const { tracker } = fakeLinear({
        YunooViewer: () => ({
          viewer: ALICE,
          organization: { urlKey: "acme" },
          teams: { nodes: [] },
        }),
        YunooIssue: () => ({
          issue: issue("ENG-7", {
            comments: {
              nodes: [
                {
                  id: "cmt_1",
                  body: "hi",
                  createdAt: "2026-07-02T01:00:00.000Z",
                  url: "https://linear.app/acme/issue/ENG-7#comment-cmt_1",
                  user: BOB,
                  botActor: null,
                  reactions: [{ id: "r1", emoji: "+1", user: ALICE }],
                },
              ],
              pageInfo: { hasNextPage: true, endCursor: "cmt_cur" },
            },
            reactions: [
              { id: "r2", emoji: "🚀", user: BOB },
              { id: "r3", emoji: "rocket", user: ALICE },
              { id: "r4", emoji: "🤷", user: BOB },
            ],
            attachments: {
              nodes: [
                {
                  url: "https://github.com/acme/web/pull/12",
                  title: "Fix it",
                  sourceType: "github",
                  metadata: { status: "merged" },
                },
                { url: "https://example.test/doc", title: "Doc", sourceType: null, metadata: {} },
              ],
            },
            history: {
              nodes: [
                {
                  id: "h1",
                  createdAt: "2026-07-01T01:00:00.000Z",
                  // An integration acted: Linear names it beside an empty user.
                  actor: null,
                  botActor: { name: "GitHub", userDisplayName: null, avatarUrl: null },
                  fromState: state("Todo", "unstarted"),
                  toState: state("Done", "completed"),
                  fromAssignee: null,
                  toAssignee: ALICE,
                  addedLabels: [{ id: "lbl_bug", name: "Bug", color: "#f00" }],
                  removedLabels: null,
                  fromTitle: null,
                  toTitle: null,
                },
              ],
            },
          }),
        }),
      });
      const api = yield* tracker;
      const detail = yield* api.getIssue({ ...target, key: "eng-7" });
      expect(detail.viewer).toBe("alice");
      expect(detail.body).toBe("body");
      expect((yield* api.probeCredential({ token: "token", fields: {} })).workspace).toBe("acme");
      // The team's own workflow, in Linear's order, with the category each state falls in.
      expect(detail.states.map((entry) => [entry.name, entry.category])).toEqual([
        ["Todo", "open"],
        ["In Progress", "open"],
        ["Done", "closed"],
        ["Canceled", "closed"],
      ]);
      expect(detail.commentsCursor).toBe("cmt_cur");
      expect(detail.comments[0]?.reactions).toEqual([
        { content: "thumbs-up", count: 1, actors: [], viewerHasReacted: true },
      ]);
      // Grouped per emoji, the viewer left out of the names; an emoji outside the vocabulary is dropped.
      expect(detail.reactions).toEqual([
        { content: "rocket", count: 2, actors: ["bob"], viewerHasReacted: true },
      ]);
      expect(detail.events.map((event) => [event.kind, event.detail])).toEqual([
        ["closed", "Done"],
        ["labeled", "Bug"],
        ["assigned", "alice"],
      ]);
      expect(detail.events[0]?.actor).toEqual({
        isBot: true,
        login: "GitHub",
        name: "GitHub",
        avatarUrl: null,
      });
      expect(detail.linkedPullRequests).toEqual([
        expect.objectContaining({ repository: "acme/web", number: 12, state: "merged" }),
      ]);

      const missing = yield* Effect.flip(api.getIssue({ ...target, key: "123" }));
      expect(missing.reason).toBe("not-found");
    }),
  );

  it.effect("reads every label before the label picker replaces the issue's labels", () =>
    Effect.gen(function* () {
      const labels = Array.from({ length: 51 }, (_, index) => ({
        id: `label_${index}`,
        name: `Label ${index}`,
        color: "#f00",
      }));
      const pageInfo = { hasNextPage: false, endCursor: null };
      const updates: Array<unknown> = [];
      const { tracker } = fakeLinear({
        YunooViewer: () => ({
          viewer: ALICE,
          organization: { urlKey: "acme" },
          teams: { nodes: [] },
        }),
        YunooIssue: () => ({
          issue: {
            ...bareDetail("ENG-7"),
            labels: { nodes: labels.slice(0, 50) },
            allLabels: { nodes: labels },
          },
        }),
        YunooTeam: () => ({
          teams: {
            nodes: [
              {
                id: "team_eng",
                key: "ENG",
                name: "Engineering",
                states: { nodes: [], pageInfo },
                labels: {
                  nodes: labels.map((label) => ({ ...label, description: null })),
                  pageInfo,
                },
                members: { nodes: [], pageInfo },
                templates: { nodes: [] },
              },
            ],
          },
          issueLabels: { nodes: [], pageInfo },
        }),
        YunooIssueUpdate: (variables) => {
          updates.push(variables.input);
          return { issueUpdate: { success: true } };
        },
      });
      const api = yield* tracker;
      const detail = yield* api.getIssue({ ...target, key: "ENG-7" });
      // Both clients remove a picked label from the names in the issue detail, then replace all labels.
      yield* api.update({
        ...target,
        key: "ENG-7",
        labels: detail.labels
          .filter((label) => label.name !== "Label 0")
          .map((label) => label.name),
      });
      expect(updates).toEqual([{ labelIds: labels.slice(1).map((label) => label.id) }]);
    }),
  );

  it.effect("files an issue in a chosen starting state and priority, and offers the states", () =>
    Effect.gen(function* () {
      const pageInfo = { hasNextPage: false, endCursor: null };
      const created: Array<unknown> = [];
      const { tracker } = fakeLinear({
        YunooTeam: () => ({
          teams: {
            nodes: [
              {
                id: "team_eng",
                key: "ENG",
                name: "Engineering",
                states: {
                  nodes: [
                    state("Done", "completed", 2),
                    state("Backlog", "backlog", 0),
                    state("Todo", "unstarted", 1),
                  ],
                  pageInfo,
                },
                labels: { nodes: [], pageInfo },
                members: { nodes: [], pageInfo },
                templates: { nodes: [] },
              },
            ],
          },
          issueLabels: { nodes: [], pageInfo },
        }),
        YunooIssueCreate: (variables) => {
          created.push(variables.input);
          return {
            issueCreate: {
              success: true,
              issue: { identifier: "ENG-9", url: "https://linear.app/acme/issue/ENG-9" },
            },
          };
        },
      });
      const api = yield* tracker;
      expect(api.capabilities).toMatchObject({ createState: true, createPriority: true });
      const candidates = yield* api.listCandidates({ ...target });
      expect(candidates.states?.map((entry) => entry.name)).toEqual(["Backlog", "Todo", "Done"]);

      const result = yield* api.create({
        ...target,
        title: "Ship it",
        body: "",
        labels: [],
        assignees: [],
        state: "Backlog",
        priority: "high",
      });
      expect(result.displayKey).toBe("ENG-9");
      expect(created).toEqual([
        {
          teamId: "team_eng",
          title: "Ship it",
          description: "",
          labelIds: [],
          stateId: "st_backlog",
          priority: 2,
        },
      ]);
      const unknown = yield* Effect.flip(
        api.create({ ...target, title: "x", body: "", labels: [], assignees: [], state: "Nope" }),
      );
      expect(unknown.message).toContain('no "Nope" state');
    }),
  );

  const entityNotFound = {
    message: "Entity not found: Issue",
    path: ["issue"],
    extensions: {
      type: "invalid input",
      code: "INPUT_ERROR",
      statusCode: 400,
      userPresentableMessage: "Could not find referenced Issue.",
    },
  };
  it.effect.each([
    { name: "Linear's own words", status: 200, errors: [entityNotFound], reason: "not-found" },
    { name: "the same from a failing server", status: 500, errors: [entityNotFound] },
    {
      name: "another error that something was not found",
      status: 200,
      errors: [{ message: "Upstream host not found" }],
    },
    {
      name: "another error beside it",
      status: 200,
      errors: [entityNotFound, { message: "Internal server error" }],
    },
  ])(
    "an issue is missing only when Linear says so: $name",
    ({ status, errors, reason = "failed" }) =>
      Effect.gen(function* () {
        const { tracker } = fakeLinear({
          YunooIssue: () => Response.json({ data: null, errors }, { status }),
        });
        const error = yield* (yield* tracker)
          .getIssue({ ...target, key: "ENG-1" })
          .pipe(Effect.flip);
        expect(error.reason).toBe(reason);
      }),
  );

  const failure = (type: string, said?: string) => ({
    message: "Argument Validation Error",
    path: ["commentCreate"],
    extensions: { type, ...(said === undefined ? {} : { userPresentableMessage: said }) },
  });
  it.effect.each([
    {
      name: "an input it turned down",
      status: 400,
      answer: { errors: [failure("invalid input", "The comment is too long.")] },
      refusal: "The comment is too long.",
    },
    {
      name: "one it turned down without words for people",
      status: 200,
      answer: { data: null, errors: [failure("invalid input")] },
      refusal: "Argument Validation Error",
    },
    { name: "an error of its own", status: 200, answer: { errors: [failure("internal error")] } },
    { name: "an error it does not name", status: 400, answer: { errors: [{ message: "No." }] } },
    {
      name: "a refusal beside another error",
      status: 200,
      answer: { errors: [failure("invalid input"), failure("internal error")] },
    },
    {
      name: "a refusal beside something written",
      status: 200,
      answer: { data: { commentCreate: { success: true } }, errors: [failure("invalid input")] },
    },
    { name: "a server error", status: 503, answer: { errors: [failure("invalid input")] } },
    { name: "an answer nobody can read", status: 400, answer: "<html>" },
    {
      name: "a change not applied",
      status: 200,
      answer: { data: { commentCreate: { success: false } } },
    },
  ])("says a write was refused only when nothing of it was made: $name", (given) =>
    Effect.gen(function* () {
      const { tracker } = fakeLinear({
        YunooIssue: () => ({ issue: bareDetail("ENG-1") }),
        YunooCommentCreate: () => Response.json(given.answer, { status: given.status }),
      });
      const error = yield* (yield* tracker)
        .comment({ ...target, key: "ENG-1", body: "Hello" })
        .pipe(Effect.flip);
      expect(error.operation).toBe("createComment");
      expect(error.reason).toBe("failed");
      expect(error.refusal).toBe(given.refusal);
    }),
  );

  it.effect("closes through the team's completed state, without a key or outside the team", () =>
    Effect.gen(function* () {
      const updates: Array<Record<string, unknown>> = [];
      const { tracker } = fakeLinear(
        {
          YunooTeam: () => ({
            teams: {
              nodes: [
                {
                  id: "team_eng",
                  key: "ENG",
                  name: "Engineering",
                  states: {
                    nodes: [
                      state("Canceled", "canceled", 3),
                      state("Done", "completed", 2),
                      state("Todo", "unstarted", 1),
                    ],
                    pageInfo: { hasNextPage: false, endCursor: null },
                  },
                  labels: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
                  members: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
                  templates: { nodes: [] },
                },
              ],
            },
            issueLabels: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
          }),
          YunooIssueUpdate: (variables) => {
            updates.push(variables);
            return { issueUpdate: { success: true } };
          },
        },
        null,
      );
      const api = yield* tracker;
      const unauthenticated = yield* Effect.flip(
        api.setState({ ...target, key: "ENG-1", state: "Done" }),
      );
      expect(unauthenticated.reason).toBe("unauthenticated");

      const connected = fakeLinear({
        YunooTeam: () => ({
          teams: {
            nodes: [
              {
                id: "team_eng",
                key: "ENG",
                name: "Engineering",
                states: {
                  nodes: [
                    state("Canceled", "canceled", 3),
                    state("Done", "completed", 2),
                    state("Todo", "unstarted", 1),
                  ],
                  pageInfo: { hasNextPage: false, endCursor: null },
                },
                labels: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
                members: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
                templates: { nodes: [] },
              },
            ],
          },
          issueLabels: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
        }),
        YunooIssue: (variables) => ({ issue: bareDetail(String(variables.id)) }),
        YunooIssueUpdate: (variables) => {
          updates.push(variables);
          return { issueUpdate: { success: true } };
        },
      });
      const live = yield* connected.tracker;
      // An identifier from another team resolves in Linear, so the team is checked before writing.
      const foreign = yield* Effect.flip(live.setState({ ...target, key: "OPS-3", state: "Done" }));
      expect(foreign.detail).toContain("OPS");
      // A move names one of the team's own states; nothing is asked for as "open" or "closed".
      yield* live.setState({ ...target, key: "ENG-1", state: "Canceled" });
      yield* live.setState({ ...target, key: "ENG-1", state: "Todo" });
      const unknown = yield* Effect.flip(
        live.setState({ ...target, key: "ENG-1", state: "closed" }),
      );
      expect(unknown.detail).toContain('no "closed" state');
      expect(updates.map((update) => update.input)).toEqual([
        { stateId: "st_canceled" },
        { stateId: "st_todo" },
      ]);
    }),
  );
});
