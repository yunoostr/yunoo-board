import type {
  Bot,
  BotId,
  EnvironmentId,
  IsoDateTime,
  ProjectId,
  YunooIssueId,
} from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { EnvironmentBot } from "../bots/botAddress.logic";
import type { EnvironmentYunooIssue } from "@yunoo/client-runtime/yunoo-issues";

const MAC = "mac" as EnvironmentId;
const VPS = "vps" as EnvironmentId;
const at = "2026-12-10T00:00:00.000Z" as IsoDateTime;

const bot = (id: string, name: string) =>
  ({
    id: id as BotId,
    name,
    role: "",
    picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
    projects: [],
    model: null,
    effort: null,
    permissions: "full-access",
    skills: [],
    mergesAlone: false,
    createdAt: at,
    updatedAt: at,
  }) satisfies Bot;

const issue = (environmentId: EnvironmentId, id: string, title: string): EnvironmentYunooIssue => ({
  environmentId,
  id: id as YunooIssueId,
  projectId: `project-${environmentId}` as ProjectId,
  number: 1,
  identifier: "YUN-1",
  title,
  description: "",
  status: "todo",
  priority: "none",
  assignee: null,
  labels: [],
  createdBy: { type: "owner" },
  pullRequestUrl: null,
  createdAt: at,
  updatedAt: at,
});

const state = vi.hoisted(() => ({
  issues: [] as ReadonlyArray<EnvironmentYunooIssue>,
  bots: [] as ReadonlyArray<EnvironmentBot>,
  disconnected: [] as ReadonlyArray<{ environmentId: EnvironmentId; label: string }>,
  connected: [] as ReadonlyArray<EnvironmentId>,
}));

vi.mock(import("~/state/yunooIssues"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentYunooIssues: () => ({
    issues: state.issues,
    views: [],
    loaded: true,
    answered: state.connected,
  }),
}));

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentBots: () => ({ entries: state.bots, loaded: true, answered: state.connected }),
  useDisconnectedEnvironments: () => state.disconnected,
}));

vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useProjects: () =>
    state.connected.map(
      (environmentId) =>
        ({
          environmentId,
          id: `project-${environmentId}` as ProjectId,
          title: "Website",
          isScratch: false,
          archivedAt: null,
        }) as never,
    ),
}));

vi.mock(import("~/state/environments"), async (importOriginal) => ({
  ...(await importOriginal()),
  useConnectedEnvironmentIds: () => state.connected,
  usePrimaryEnvironmentId: () => MAC,
  useEnvironments: () =>
    ({
      environments: state.connected.map((environmentId) => ({
        environmentId,
        label: environmentId === VPS ? "VPS" : "Mac",
      })),
    }) as never,
  useEnvironment: (environmentId: EnvironmentId | null) =>
    environmentId === null
      ? null
      : ({
          environmentId,
          label: environmentId === VPS ? "VPS" : "Mac",
          serverConfig: null,
        } as never),
}));

import { SidebarProvider } from "../ui/sidebar";
import { YunooIssuesView } from "./YunooIssuesView";
import { YunooNewIssue } from "./YunooNewIssue";

const renderPage = () =>
  render(
    <SidebarProvider>
      <YunooIssuesView onCreate={() => undefined} />
    </SidebarProvider>,
  );

it("lists the issues of every environment, each naming its own, and keeps same ids apart", async () => {
  state.connected = [MAC, VPS];
  state.disconnected = [];
  state.bots = [
    { environmentId: MAC, bot: bot("arthur", "Arthur") },
    { environmentId: VPS, bot: bot("arthur", "Arthur") },
  ];
  state.issues = [issue(MAC, "same", "Fix the Mac build"), issue(VPS, "same", "Fix the VPS build")];
  await using screen = await renderPage();
  await expect.element(screen.getByText("Fix the Mac build")).toBeInTheDocument();
  await expect.element(screen.getByText("Fix the VPS build")).toBeInTheDocument();
  await expect.element(screen.getByLabelText("Machine, Mac")).toBeInTheDocument();
  await expect.element(screen.getByLabelText("Machine, VPS")).toBeInTheDocument();
  const links = [...screen.container.querySelectorAll("a")].map((link) =>
    link.getAttribute("href"),
  );
  // Each issue opens on the issues page, in the Yunoo source, with its own environment.
  expect(links).toContain("/issues?host=yunoo&yunooEnvironmentId=mac&yunooIssueId=same");
  expect(links).toContain("/issues?host=yunoo&yunooEnvironmentId=vps&yunooIssueId=same");
});

it("names no environment when the issues come from one, and says which one is disconnected", async () => {
  state.connected = [MAC];
  state.disconnected = [{ environmentId: VPS, label: "VPS" }];
  state.bots = [];
  state.issues = [issue(MAC, "one", "Fix the Mac build")];
  await using screen = await renderPage();
  await expect.element(screen.getByText("Fix the Mac build")).toBeInTheDocument();
  expect(screen.container.querySelector("[data-slot=context-chip]")).toBeNull();
  await expect
    .element(screen.getByText("VPS is disconnected. Its issues are hidden until it reconnects."))
    .toBeInTheDocument();
});

it("creates an issue in the environment of its project, and offers that environment's bots only", async () => {
  state.connected = [MAC, VPS];
  state.disconnected = [];
  state.bots = [
    { environmentId: MAC, bot: bot("marcel", "Marcel") },
    { environmentId: VPS, bot: bot("arthur", "Arthur") },
  ];
  state.issues = [];
  await using _screen = await render(
    <SidebarProvider>
      <YunooNewIssue open onOpenChange={() => undefined} />
    </SidebarProvider>,
  );
  // The primary environment's project is the default one; the other is named after its environment.
  await expect
    .element(page.getByRole("button", { name: "Project" }))
    .toHaveTextContent("Website · Mac");
  // This test loads no stylesheet, so the dialog's fixed overlay covers the unpositioned pills:
  // open the menu from the keyboard.
  page.getByRole("button", { name: "Assignee" }).element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("menuitemradio", { name: "Marcel" })).toBeInTheDocument();
  expect(page.getByRole("menuitemradio", { name: "Arthur" }).elements()).toHaveLength(0);
});
