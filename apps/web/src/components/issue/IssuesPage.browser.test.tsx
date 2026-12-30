import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import type { EnvironmentYunooIssue } from "@yunoo/client-runtime/yunoo-issues";
import { Profiler } from "react";
import {
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  type IssueListInput,
  type IssueListResult,
} from "@yunoo/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@yunoo/shared/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { AppFrameContext } from "../new-design/appFrameSlots";

const selectedIssue = {
  who: "all",
  status: "open",
  selectedEnvironmentId: "env-1",
  selectedProjectId: "project-1",
  tracker: "github",
  scope: "owner/repo",
  key: "7",
} as const;
const state = vi.hoisted(() => ({
  navigate: vi.fn(),
  loadPage:
    vi.fn<
      (request: { input: IssueListInput }) => Promise<AsyncResult.AsyncResult<IssueListResult>>
    >(),
  registry: null as unknown as AtomRegistry.AtomRegistry,
  detailReads: [] as Array<string>,
  search: null as Record<string, string> | null,
  yunooIssues: [] as ReadonlyArray<EnvironmentYunooIssue>,
  listError: null as string | null,
  projects: [] as ReadonlyArray<EnvironmentProject>,
}));
const environmentId = EnvironmentId.make("env-1");
const answers = Atom.make<ReadonlyArray<readonly [EnvironmentId, IssueListResult]>>([]);

vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useNavigate: (() => state.navigate) as never,
  useBlocker: (() => undefined) as never,
  useSearch: (() => state.search ?? selectedIssue) as never,
}));
vi.mock(import("~/state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  return {
    ...(await original()),
    primaryServerKeybindingsAtom: Atom.make(DEFAULT_RESOLVED_KEYBINDINGS) as never,
  };
});
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    environments: [
      {
        environmentId: "env-1",
        label: "Local",
        serverConfig: { environment: { capabilities: { issues: true } } },
      },
    ],
  })) as never,
  useIssuesSupported: () => true,
}));
vi.mock(import("~/state/yunooIssues"), async (original) => ({
  ...(await original()),
  useEnvironmentYunooIssues: () => ({
    issues: state.yunooIssues,
    views: [],
    loaded: true,
    answered: [environmentId],
  }),
}));
vi.mock(import("~/state/bots"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const picture = { kind: "yunoo", color: "#38a8f5", accessory: "none" };
  const felix = { environmentId: "env-1", bot: { id: "felix", name: "Felix", picture } };
  return {
    ...(await original()),
    environmentBotsAtom: Atom.make({ entries: [felix], loaded: true, answered: [] }) as never,
    useEnvironmentBots: () => ({ entries: [], loaded: true, answered: [environmentId] }),
    useDisconnectedEnvironments: () => [],
  };
});
vi.mock(import("~/state/threads"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const actual = await original();
  return {
    ...actual,
    environmentThreadShells: {
      ...actual.environmentThreadShells,
      threadShellsAtom: Atom.make<ReadonlyArray<EnvironmentThreadShell>>([]),
    },
  };
});
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => state.projects,
}));
vi.mock(import("~/state/issues"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    issueEnvironment: {
      ...actual.issueEnvironment,
      detail: ((target: Parameters<typeof actual.issueEnvironment.detail>[0]) => {
        state.detailReads.push(JSON.stringify(target));
        return actual.issueEnvironment.detail(target);
      }) as never,
    },
    useIssueList: () => ({
      answers: useAtomValue(answers),
      readAnswers: () => state.registry.get(answers),
      isPending: false,
      error: state.listError,
      refresh: () => {},
      reload: () => {},
      retry: () => {},
    }),
    useIssueFilterCandidates: () => ({
      labels: [
        { name: "bug", color: "d73a4a", description: null },
        { name: "docs", color: "0075ca", description: null },
      ],
      assignees: [
        { id: "1", login: "alice", name: null, avatarUrl: null },
        { id: "2", login: "carol", name: null, avatarUrl: null },
      ],
      error: null,
      isPending: false,
      truncated: false,
      assigneeSearch: [],
    }),
  };
});
vi.mock(import("~/state/use-atom-command"), async (original) => {
  const { useAtomCommand } = await original();
  const { issueEnvironment } = await import("~/state/issues");
  return {
    useAtomCommand: (command, options) =>
      Object.is(command, issueEnvironment.listPage)
        ? (state.loadPage as never)
        : useAtomCommand(command, options),
  };
});

import {
  ISSUES_PANEL_REF,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { environmentThreadShells } from "~/state/threads";
import { IssuesPage } from "./IssuesPage";

function setup() {
  state.navigate.mockReset();
  state.loadPage.mockReset();
  state.detailReads = [];
  state.search = null;
  state.yunooIssues = [];
  state.listError = null;
  state.projects = [];
  const registry = AtomRegistry.make();
  state.registry = registry;
  useRightPanelStore.setState({ byThreadKey: {}, userActionRevisionByThreadKey: {} });
  return { registry, [Symbol.dispose]: () => registry.dispose() };
}

const panelSurfaces = () =>
  selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ISSUES_PANEL_REF).surfaces;

const cursorKey = "github.com owner/repo";

function issuePage(key: string, title: string, next: string): IssueListResult {
  const tracker = IssueTrackerKind.make("github");
  return {
    viewers: {},
    trackers: [
      {
        tracker,
        host: "github.com",
        projectCount: 1,
        configured: true,
        capabilities: null,
        detail: null,
      },
    ],
    errors: [],
    entries: [
      {
        tracker,
        host: "github.com",
        scope: "owner/repo",
        key,
        displayKey: `#${key}`,
        title,
        url: `https://github.com/owner/repo/issues/${key}`,
        projectId: ProjectId.make("project-1"),
        projectTitle: "repo",
        state: { category: "open", name: "Open" },
        createdAt: "2026-10-01T00:00:00.000Z",
        updatedAt: "2026-10-01T00:00:00.000Z",
        closedAt: null,
        author: null,
        assignees: [],
        labels: [],
        commentCount: 0,
      },
    ],
    nextCursors: { [cursorKey]: next },
  };
}

describe("IssuesPage selection", () => {
  it("hides the issue panel when Back clears the selection and reopens it on Forward", async () => {
    using setupState = setup();
    setupState.registry.set(answers, [[environmentId, issuePage("7", "Selected issue", "next")]]);
    const listOnly = { who: "all", status: "open" };
    state.search = listOnly;
    const ui = () => (
      <RegistryContext value={setupState.registry}>
        <IssuesPage />
      </RegistryContext>
    );
    await using screen = await render(ui());
    const row = screen.getByRole("button", { name: /Selected issue/ });
    const panelOpen = () =>
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ISSUES_PANEL_REF)
        .isOpen;

    await act(() => (row.element() as HTMLButtonElement).click());
    state.search = selectedIssue;
    await screen.rerender(ui());
    await expect.element(row).toHaveAttribute("aria-current", "true");
    const tabs = panelSurfaces();

    state.search = listOnly;
    await screen.rerender(ui());
    await expect.element(row).not.toHaveAttribute("aria-current");
    expect(panelOpen()).toBe(false);
    expect(panelSurfaces()).toEqual(tabs);

    state.search = selectedIssue;
    await screen.rerender(ui());
    await expect.element(row).toHaveAttribute("aria-current", "true");
    expect(panelOpen()).toBe(true);
  });
});

describe("IssuesPage sources", () => {
  const yunooIssue = {
    environmentId,
    id: "issue-1" as never,
    projectId: ProjectId.make("project-1"),
    number: 1,
    identifier: "YUN-1",
    title: "Hand this to a bot",
    description: "",
    status: "todo",
    priority: "none",
    assignee: null,
    labels: [],
    createdBy: { type: "owner" },
    pullRequestUrl: null,
    createdAt: "2026-10-01T00:00:00.000Z" as never,
    updatedAt: "2026-10-02T00:00:00.000Z" as never,
  } satisfies EnvironmentYunooIssue;
  const renderPage = (search: Record<string, string>) => {
    state.search = search;
    return render(
      <RegistryContext value={state.registry}>
        <IssuesPage />
      </RegistryContext>,
    );
  };

  it("lists the Yunoo issues among a tracker's in one list, each row marked with its source", async () => {
    using setupState = setup();
    setupState.registry.set(answers, [[environmentId, issuePage("7", "Tracker issue", "next")]]);
    state.yunooIssues = [yunooIssue];
    await using screen = await renderPage({ who: "all", status: "open" });
    await expect.element(screen.getByText("Hand this to a bot")).toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: /Tracker issue/ })).toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: /^New issue/ }).first())
      .toBeInTheDocument();
    const yunooRow = screen.getByTestId("yunoo-issue-row").element();
    const trackerRow = screen.getByRole("button", { name: /Tracker issue/ }).element();
    expect(yunooRow.textContent).toContain("Yunoo");
    expect(trackerRow.textContent).toContain("GitHub");
    // Newest first, whatever the source.
    expect(
      yunooRow.compareDocumentPosition(trackerRow) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("leaves the Yunoo issues out once one tracker is picked", async () => {
    using setupState = setup();
    setupState.registry.set(answers, [[environmentId, issuePage("7", "Tracker issue", "next")]]);
    state.yunooIssues = [yunooIssue];
    await using screen = await renderPage({ who: "all", status: "open", host: "github.com" });
    await expect.element(screen.getByRole("button", { name: /Tracker issue/ })).toBeInTheDocument();
    expect(screen.getByText("Hand this to a bot").elements()).toHaveLength(0);
  });

  it("shows the board and the views on the Yunoo source, and no tracker", async () => {
    using setupState = setup();
    setupState.registry.set(answers, [[environmentId, issuePage("7", "Tracker issue", "next")]]);
    state.yunooIssues = [yunooIssue];
    await using screen = await renderPage({ who: "all", status: "open", host: "yunoo" });
    await expect.element(screen.getByText("Hand this to a bot")).toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: "Board" })).toBeInTheDocument();
    await expect.element(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Tracker issue").elements()).toHaveLength(0);
  });

  it("opens a tracker issue link even with the Yunoo source in the address", async () => {
    using setupState = setup();
    setupState.registry.set(answers, [[environmentId, issuePage("7", "Tracker issue", "next")]]);
    state.yunooIssues = [yunooIssue];
    await using screen = await renderPage({ ...selectedIssue, host: "yunoo" });
    await expect
      .element(screen.getByRole("button", { name: /Tracker issue/ }))
      .toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: /^Board$/ }).elements()).toHaveLength(0);
    expect(panelSurfaces()).toHaveLength(1);
  });

  it("hides the Yunoo group under a label or assignee filter, and the projects the list hides", async () => {
    using setupState = setup();
    setupState.registry.set(answers, [[environmentId, issuePage("7", "Tracker issue", "next")]]);
    state.yunooIssues = [yunooIssue];
    const list = { who: "all", status: "open" };
    {
      await using screen = await renderPage({ ...list, assignee: "alice" });
      await expect
        .element(screen.getByRole("button", { name: /Tracker issue/ }))
        .toBeInTheDocument();
      expect(screen.getByText("Hand this to a bot").elements()).toHaveLength(0);
    }
    {
      await using screen = await renderPage({ ...list, label: ["bug"] as never });
      await expect.element(screen.getByRole("button", { name: /Filters/ })).toBeInTheDocument();
      expect(screen.getByText("Hand this to a bot").elements()).toHaveLength(0);
    }
    {
      await using screen = await renderPage({
        ...list,
        hideProjects: [[environmentId, yunooIssue.projectId]] as never,
      });
      await expect
        .element(screen.getByText("No issues under these filters.").first())
        .toBeInTheDocument();
      expect(screen.getByText("Hand this to a bot").elements()).toHaveLength(0);
    }
  });

  it("keeps the Yunoo issues when every tracker fails", async () => {
    using _setupState = setup();
    state.listError = "Linear is down.";
    state.yunooIssues = [yunooIssue];
    await using screen = await renderPage({ who: "all", status: "open" });
    await expect.element(screen.getByText("Hand this to a bot")).toBeInTheDocument();
    await expect.element(screen.getByText(/Linear is down\./)).toBeInTheDocument();
  });

  it("asks for every chosen label on a Yunoo issue", async () => {
    using _setupState = setup();
    state.yunooIssues = [{ ...yunooIssue, labels: ["bug"] }];
    const list = { who: "all", status: "open" };
    {
      await using screen = await renderPage({ ...list, label: ["bug"] as never });
      await expect.element(screen.getByText("Hand this to a bot")).toBeInTheDocument();
    }
    {
      await using screen = await renderPage({ ...list, label: ["bug", "docs"] as never });
      await expect.element(screen.getByRole("button", { name: /Filters/ })).toBeInTheDocument();
      expect(screen.getByText("Hand this to a bot").elements()).toHaveLength(0);
    }
  });

  it("says New issue whatever the sources on the page", async () => {
    using setupState = setup();
    setupState.registry.set(answers, [[environmentId, issuePage("7", "Tracker issue", "next")]]);
    {
      await using screen = await renderPage({ who: "all", status: "open" });
      await expect
        .element(screen.getByRole("button", { name: /^New issue/ }).first())
        .toBeInTheDocument();
    }
    {
      await using screen = await renderPage({ who: "all", status: "open", host: "yunoo" });
      await expect
        .element(screen.getByRole("button", { name: /^New issue/ }).first())
        .toBeInTheDocument();
    }
  });

  it("leaves the open tracker issue when Yunoo is picked in the source menu", async () => {
    using setupState = setup();
    setupState.registry.set(answers, [[environmentId, issuePage("7", "Tracker issue", "next")]]);
    state.yunooIssues = [yunooIssue];
    await using screen = await renderPage({ ...selectedIssue });
    await screen.getByRole("button", { name: /Filter by source/ }).click();
    await page.getByRole("menuitemradio", { name: "Yunoo" }).click();
    const search = state.navigate.mock.lastCall?.[0]?.search;
    expect(search).toMatchObject({ host: "yunoo" });
    expect(search).not.toHaveProperty("tracker");
    expect(search).not.toHaveProperty("key");
    expect(search).not.toHaveProperty("selectedProjectId");
    // The page follows that address onto the Yunoo source.
    state.search = { ...search };
    await screen.rerender(
      <RegistryContext value={state.registry}>
        <IssuesPage />
      </RegistryContext>,
    );
    await expect.element(screen.getByText("Hand this to a bot")).toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: /^Board$/ })).toBeInTheDocument();
  });

  describe("in the new design's frame", () => {
    const project = (id: string, title: string) =>
      ({
        id: ProjectId.make(id),
        environmentId,
        title,
        workspaceRoot: `/work/${title}`,
        repositoryIdentity: null,
      }) as unknown as EnvironmentProject;
    const slot = () => document.body.appendChild(document.createElement("div"));
    async function renderFramed(search: Record<string, string>, onRender = () => {}) {
      const slots = { topRow: slot(), tools: slot(), list: slot(), page: slot() };
      state.search = search;
      const frame = { ...slots, coverRow: null, setListTitle: () => {} };
      const view = () => (
        <RegistryContext value={state.registry}>
          <AppFrameContext value={frame}>
            <Profiler id="page" onRender={onRender}>
              <IssuesPage />
            </Profiler>
          </AppFrameContext>
        </RegistryContext>
      );
      const screen = await render(view());
      return {
        follow: async (next: object) => {
          state.search = { ...next } as Record<string, string>;
          await screen.rerender(view());
        },
        [Symbol.asyncDispose]: async () => {
          await screen[Symbol.asyncDispose]();
          for (const element of Object.values(slots)) element.remove();
        },
      };
    }
    const lastSearch = () => state.navigate.mock.lastCall?.[0]?.search;

    it("groups Yunoo's and the tracker's issues by status, with the tabs for the state", async () => {
      using setupState = setup();
      setupState.registry.set(answers, [[environmentId, issuePage("7", "Tracker issue", "next")]]);
      state.yunooIssues = [{ ...yunooIssue, status: "in_review" }];
      await using _ = await renderFramed({ who: "all", status: "open" });
      await expect
        .element(page.getByRole("region", { name: "In Review" }).getByText("Hand this to a bot"))
        .toBeInTheDocument();
      await expect
        .element(page.getByRole("region", { name: "Todo" }).getByText("Tracker issue"))
        .toBeInTheDocument();
      // The tracker holds another page.
      await expect.element(page.getByRole("button", { name: /^Load more/ })).toBeInTheDocument();
      await expect
        .element(page.getByRole("tab", { name: "Open" }))
        .toHaveAttribute("aria-selected", "true");
      await page.getByRole("tab", { name: "Done" }).click();
      expect(lastSearch()).toMatchObject({ status: "closed" });
    });

    it("narrows to one project by hiding the others, and keeps the counts of the whole list", async () => {
      using setupState = setup();
      setupState.registry.set(answers, [[environmentId, issuePage("7", "Tracker issue", "next")]]);
      state.projects = [project("project-1", "poterie"), project("project-2", "boutique")];
      state.yunooIssues = [
        yunooIssue,
        {
          ...yunooIssue,
          id: "issue-2" as never,
          title: "Sell clay",
          projectId: ProjectId.make("project-2"),
        },
      ];
      await using screen = await renderFramed({ who: "all", status: "open" });
      await expect
        .element(page.getByRole("button", { name: /^All issues ?3\+$/ }))
        .toBeInTheDocument();
      await page.getByRole("button", { name: /boutique/ }).click();
      expect(lastSearch()).toMatchObject({ hideProjects: [["env-1", "project-1"]] });
      await screen.follow(lastSearch());
      await expect.element(page.getByText("Sell clay")).toBeInTheDocument();
      expect(page.getByText("Hand this to a bot").elements()).toHaveLength(0);
      await expect
        .element(page.getByRole("button", { name: /boutique ?1\+$/ }))
        .toHaveAttribute("aria-current", "true");
      await expect
        .element(page.getByRole("button", { name: /^All issues ?3\+$/ }))
        .toBeInTheDocument();
      await page.getByRole("button", { name: /^All issues ?3\+$/ }).click();
      expect(lastSearch()).not.toHaveProperty("hideProjects");
    });

    it("opens a Yunoo issue as a page over the list, and Issues goes back", async () => {
      using setupState = setup();
      setupState.registry.set(answers, [[environmentId, issuePage("7", "Tracker issue", "next")]]);
      state.yunooIssues = [yunooIssue];
      const list = { who: "all", status: "open" };
      await using screen = await renderFramed(list);
      const row = page.getByText("Hand this to a bot");
      await expect.element(row).toBeInTheDocument();
      const kept = row.element();
      await screen.follow({ ...list, yunooEnvironmentId: "env-1", yunooIssueId: "issue-1" });
      await expect
        .element(page.getByRole("textbox", { name: "Title" }))
        .toHaveValue("Hand this to a bot");
      // The list waits under the page, where it was, out of reach of the keyboard.
      expect(kept.isConnected).toBe(true);
      expect(kept.closest("[inert]")).not.toBeNull();
      await expect.element(page.getByRole("tab", { name: "Open" })).not.toBeInTheDocument();
      await page.getByRole("button", { name: "Issues", exact: true }).click();
      expect(lastSearch()).toMatchObject({ status: "open" });
      expect(lastSearch()).not.toHaveProperty("yunooIssueId");
      await screen.follow(list);
      await expect.element(row).toBeVisible();
      expect(row.element()).toBe(kept);
    });

    it("opens a Linear issue of its own source as a page, with Issues and the cross", async () => {
      using _setup = setup();
      const list = { who: "all", status: "open", host: "linear" };
      await using screen = await renderFramed(list);
      await expect
        .element(page.getByRole("button", { name: "Issues", exact: true }))
        .not.toBeInTheDocument();
      await screen.follow({ ...list, linearIssueId: "linear-1" });
      await page.getByRole("button", { name: "Issues", exact: true }).click();
      expect(lastSearch()).toMatchObject({ host: "linear" });
      expect(lastSearch()).not.toHaveProperty("linearIssueId");
    });

    it("shows what no bot has", async () => {
      using setupState = setup();
      setupState.registry.set(answers, [[environmentId, issuePage("7", "Tracker issue", "next")]]);
      state.yunooIssues = [
        yunooIssue,
        {
          ...yunooIssue,
          id: "issue-2" as never,
          title: "A bot has it",
          assignee: { type: "bot", botId: "felix" as never },
        },
      ];
      await using _ = await renderFramed({ who: "all", status: "open" });
      await expect.element(page.getByText("A bot has it")).toBeInTheDocument();
      await page.getByRole("button", { name: /^Without a bot/ }).click();
      await expect.element(page.getByText("Hand this to a bot")).toBeInTheDocument();
      expect(page.getByText("A bot has it").elements()).toHaveLength(0);
    });

    it("follows a thread's links without drawing again while a thread writes", async () => {
      using setupState = setup();
      setupState.registry.set(answers, [[environmentId, issuePage("7", "Tracker issue", "next")]]);
      const shells = environmentThreadShells.threadShellsAtom as unknown as Atom.Writable<
        ReadonlyArray<object>
      >;
      const link = { tracker: "github", host: "github.com", scope: "owner/repo", key: "7" };
      const thread = {
        environmentId,
        id: "thread-1",
        source: { botId: "felix" },
        updatedAt: "2026-10-01",
      };
      setupState.registry.set(shells, [thread]);
      const onRender = vi.fn();
      await using _ = await renderFramed({ who: "all", status: "open" }, onRender);
      await expect.element(page.getByText("Tracker issue")).toBeInTheDocument();
      expect(page.getByLabelText("Felix").elements()).toHaveLength(0);
      onRender.mockClear();
      for (const updatedAt of ["2026-10-02", "2026-10-03"]) {
        await act(() => setupState.registry.set(shells, [{ ...thread, updatedAt }]));
      }
      expect(onRender).not.toHaveBeenCalled();
      await act(() => setupState.registry.set(shells, [{ ...thread, issues: [link] }]));
      expect(onRender).toHaveBeenCalled();
      await expect.element(page.getByLabelText("Felix")).toBeInTheDocument();
    });

    it("keeps the sort, the source and today's filters behind one button", async () => {
      using setupState = setup();
      setupState.registry.set(answers, [[environmentId, issuePage("7", "Tracker issue", "next")]]);
      await using _ = await renderFramed({ who: "all", status: "open" });
      await page.getByRole("button", { name: "Filter and sort" }).click();
      for (const name of [/^Sort/, /^Source/, /^Involvement/, /^Labels/, /^Assignee/]) {
        await expect.element(page.getByRole("menuitem", { name })).toBeInTheDocument();
      }
      await page.getByRole("menuitem", { name: /^Sort/ }).click();
      await page.getByRole("menuitemradio", { name: "Newest" }).click();
      expect(lastSearch()).toMatchObject({ order: "created" });
    });
  });
});
