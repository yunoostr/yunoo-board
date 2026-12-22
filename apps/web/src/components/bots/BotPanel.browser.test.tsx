import type { Bot, BotId, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const environmentId = "env" as EnvironmentId;
const hugo = {
  id: "hugo" as BotId,
  name: "Hugo",
  role: "Team lead",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  mainThreadId: "home" as ThreadId,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
} satisfies Bot;
const thread = (id: string, title: string, source: object, fields: object = {}) => ({
  id,
  environmentId,
  projectId: "project",
  title,
  settledAt: null,
  archivedAt: null,
  deletedAt: null,
  createdAt: "2026-12-21T10:00:00.000Z",
  updatedAt: "2026-12-21T10:00:00.000Z",
  latestUserMessageAt: null,
  latestRun: null,
  runtime: null,
  lineage: {},
  issues: [],
  source,
  ...fields,
});
const shells = [
  thread("home", "Year tab", { botId: hugo.id, creationSource: "web" }),
  thread("worker", "Keyboard in the year tab", {
    originBot: { botId: hugo.id },
    spawnedBy: { threadId: "home" },
  }),
  thread("other", "Someone else's", { botId: "camille", creationSource: "web" }),
];
const inboxItem = (id: string, threadId: string, title: string) => ({
  environmentId,
  item: {
    id,
    threadId,
    botId: null,
    projectId: "project",
    title,
    summary: "Page Up and Page Down: 10 years or 1?",
    createdAt: "2026-12-21T10:00:00.000Z",
    readAt: null,
    doneAt: null,
    kind: "question",
    requestId: "request",
    responseCapability: "live",
    questions: [],
  },
});

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useBotsOf: () => ({ environmentId, bots: [hugo], loaded: true }),
  useBotMemory: () => ({ data: null, error: null }) as never,
}));
const projectState = vi.hoisted(() => ({ scratch: false }));
vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useVisibleThreadShells: (() => shells) as never,
  useProject: (() => ({
    environmentId: "env",
    id: "project",
    title: projectState.scratch ? "No project" : "site-vitrine",
    workspaceRoot: "/work/site-vitrine",
    faviconPath: null,
    projectIcon: { kind: "monogram", text: "SV", color: "amber" },
    isScratch: projectState.scratch,
  })) as never,
}));
vi.mock(import("~/state/inbox"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentInbox: (() => ({
    items: [
      inboxItem("mine", "worker", "Keyboard in the year tab"),
      inboxItem("theirs", "other", "Someone else's"),
    ],
  })) as never,
}));
vi.mock(import("~/state/yunooIssues"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentYunooIssues: (() => ({ issues: [], views: [], loaded: true })) as never,
}));

import { BotPanel } from "./BotPanel";

it("lists the bot's threads, what waits for you from them, and says when it has no issues", async () => {
  await using screen = await render(
    <BotPanel threadRef={scopeThreadRef(environmentId, "home" as ThreadId)} botId={hugo.id} />,
  );
  await expect.element(screen.getByText("Keyboard in the year tab")).toBeInTheDocument();
  // The main chat is where the panel is open, not one of its threads.
  expect(screen.container.textContent).not.toContain("Year tab");
  expect(screen.container.textContent).not.toContain("Someone else's");

  await screen.getByRole("button", { name: /For you/ }).click();
  await expect
    .element(screen.getByText("Page Up and Page Down: 10 years or 1?"))
    .toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("Someone else's");

  await screen.getByRole("button", { name: /Issues/ }).click();
  await expect.element(screen.getByText("No issues for Hugo.")).toBeInTheDocument();
});

it("puts the project's icon before its name on each thread, and says nothing for no project", async () => {
  projectState.scratch = false;
  await using screen = await render(
    <BotPanel threadRef={scopeThreadRef(environmentId, "home" as ThreadId)} botId={hugo.id} />,
  );
  const row = screen.getByRole("button", { name: /Keyboard in the year tab/ });
  await expect.poll(() => row.element().textContent).toContain("site-vitrine");
  const icon = row.element().querySelector("[data-slot=project-monogram]");
  const name = screen.getByText("site-vitrine", { exact: true }).element();
  expect(icon?.compareDocumentPosition(name)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

  projectState.scratch = true;
  await screen.rerender(
    <BotPanel threadRef={scopeThreadRef(environmentId, "home" as ThreadId)} botId={hugo.id} />,
  );
  await expect.element(screen.getByText("Keyboard in the year tab")).toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("No project");
  expect(screen.container.querySelector("[data-slot=project-monogram]")).toBeNull();
});
