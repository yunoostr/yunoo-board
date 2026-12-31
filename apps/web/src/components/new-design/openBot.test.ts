import type { AnyRouter } from "@tanstack/react-router";
import { BotId, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const known = vi.hoisted(() => ({
  newDesign: true,
  snapshot: true,
  shells: [] as ReadonlyArray<object>,
  projects: {} as Record<string, object>,
}));
const environmentId = EnvironmentId.make("workshop");
const hugo = { id: BotId.make("hugo"), name: "Hugo", mainThreadId: ThreadId.make("main") };

vi.mock("~/hooks/useNewDesign", () => ({ isNewDesign: () => known.newDesign }));
vi.mock("~/rpc/atomRegistry", () => ({
  appAtomRegistry: { get: (atom: () => object | boolean) => atom() },
}));
vi.mock("~/state/bots", () => ({
  readSidebarBots: () => ({ entries: [{ environmentId, bot: hugo }] }),
}));
vi.mock("~/state/entities", () => ({
  readProject: ({ projectId }: { readonly projectId: string }) => known.projects[projectId] ?? null,
  readVisibleThreadShells: () => known.shells,
}));
vi.mock("~/state/server", () => ({
  environmentServerConfigsAtom: () => new Map([[environmentId, { scratchWorkspaceRoot: "/home" }]]),
}));
vi.mock("~/state/shell", () => ({
  environmentShell: { hasSnapshotAtom: () => () => known.snapshot },
}));

import { openBot, openBotHome } from "./openBot";

const navigate = vi.fn(async (_: object) => {});
const router = { navigate } as object as AnyRouter;
const input = { environmentId, botId: hugo.id };
const shell = (id: string, fields: object = {}) => ({
  id,
  environmentId,
  projectId: "home",
  createdAt: "2026-12-10T10:00:00.000Z",
  settledAt: null,
  archivedAt: null,
  deletedAt: null,
  title: id,
  pinnedAt: null,
  snoozedUntil: null,
  latestRun: null,
  latestUserMessageAt: null,
  runtime: null,
  pullRequests: [],
  source: { botId: hugo.id, latestVisibleMessage: null, deletedAt: null },
  lineage: { parentThreadId: null, relationshipToParent: null },
  ...fields,
});
const said = { latestUserMessageAt: "2026-12-10T10:00:00.000Z" };
const page = { to: "/bots/$environmentId/$botId", params: input, replace: false };
const thread = (threadId: string) => ({
  to: "/$environmentId/$threadId",
  params: { environmentId, threadId },
  replace: false,
});

beforeEach(() => {
  navigate.mockClear();
  known.newDesign = true;
  known.snapshot = true;
  known.projects = { home: { workspaceRoot: "/home" }, pottery: { workspaceRoot: "/pottery" } };
  known.shells = [shell("main"), shell("t1", { ...said, projectId: "pottery" })];
});

it("goes straight to the conversation, without passing by an empty Home", async () => {
  await openBot(router, input);
  await openBot(router, { ...input, without: new Set([ThreadId.make("t1")]), replace: true });
  known.shells = [shell("main", said), shell("t1", said)];
  await openBot(router, input);
  expect(navigate.mock.calls.map(([to]) => to)).toEqual([
    thread("t1"),
    { ...thread("main"), replace: true },
    thread("main"),
  ]);
});

it("lets the bot's page decide while its threads are not known", async () => {
  known.snapshot = false;
  await openBot(router, input);
  await openBot(router, { ...input, botId: BotId.make("celeste") });
  expect(navigate.mock.calls.map(([to]) => to)).toEqual([
    { ...page, state: { opensBot: true } },
    { ...page, params: { environmentId, botId: "celeste" }, state: { opensBot: true } },
  ]);
});

it("asks the server for a Home that is missing or was moved", async () => {
  await openBotHome(router, input);
  known.shells = [shell("main", { projectId: "pottery" })];
  await openBotHome(router, input);
  known.shells = [];
  await openBot(router, input);
  expect(navigate.mock.calls.map(([to]) => to)).toEqual([thread("main"), page, page]);
});

it("opens the bot's page as before in the previous design", async () => {
  known.newDesign = false;
  await openBot(router, input);
  expect(navigate).toHaveBeenCalledExactlyOnceWith(page);
});
