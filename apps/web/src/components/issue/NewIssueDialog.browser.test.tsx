import {
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  TrimmedNonEmptyString,
  type IssueCapabilities,
} from "@yunoo/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { NewDesignFrame } from "../../../test/newDesignFrame";
import { act, render } from "../../../test/render";
import {
  trackerDestinationKey,
  type TrackerDestination,
} from "@yunoo/client-runtime/new-issue-destinations";

const state = vi.hoisted(() => ({
  createInTracker: vi.fn<(request: { input: Record<string, unknown> }) => Promise<unknown>>(),
}));
vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: {
      states: [{ name: "default", category: "open" }],
      assignees: [{ id: "1", login: "none", name: null, avatarUrl: null }],
      labels: [],
    },
  })) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => {
  const { useAtomCommand } = await original();
  const { issueEnvironment } = await import("~/state/issues");
  return {
    useAtomCommand: (command, options) =>
      Object.is(command, issueEnvironment.create)
        ? (state.createInTracker as never)
        : useAtomCommand(command, options),
  };
});

import { NewIssueDialog } from "./NewIssueDialog";

const environmentId = EnvironmentId.make("env-1");
const capabilities: IssueCapabilities = {
  create: true,
  edit: true,
  comment: true,
  labels: true,
  assignees: true,
  reactions: false,
  templates: false,
  linkedPullRequests: false,
  events: false,
  search: false,
  createState: true,
};
const linear: TrackerDestination = {
  environmentId,
  input: {
    projectId: ProjectId.make("project-1"),
    tracker: IssueTrackerKind.make("linear"),
    host: TrimmedNonEmptyString.make("linear.app"),
    scope: TrimmedNonEmptyString.make("YB"),
  },
  capabilities,
};
const projects = [{ id: ProjectId.make("project-1"), title: "App", environmentId }];

const dialog = (trackers: ReadonlyArray<TrackerDestination>, trackersPending: boolean) => (
  <NewIssueDialog
    open
    onOpenChange={() => {}}
    projects={projects}
    bots={[]}
    environmentLabel={() => "Local"}
    projectId={null}
    defaultStatus="todo"
    trackers={trackers}
    trackersPending={trackersPending}
  />
);

function remember(key: string) {
  localStorage.setItem("yunoo.issues.newIssueDestination", JSON.stringify(key));
}

describe("NewIssueDialog", () => {
  it("keeps the last destination on screen while the trackers answer", async () => {
    remember(trackerDestinationKey(linear));
    try {
      await using screen = await render(dialog([], true));
      const pill = screen.getByRole("button", { name: "Destination" });
      await expect.element(pill).toHaveTextContent("Loading…");
      await expect.element(screen.getByRole("button", { name: "Status" })).not.toBeInTheDocument();
      await screen.rerender(dialog([linear], false));
      await expect.element(pill).toHaveTextContent("Linear · YB");
    } finally {
      localStorage.clear();
    }
  });

  it("says the last destination is unavailable when its tracker failed, and Create stays off", async () => {
    remember(trackerDestinationKey(linear));
    state.createInTracker.mockReset();
    try {
      await using screen = await render(dialog([], false));
      await expect
        .element(screen.getByRole("button", { name: "Destination" }))
        .toHaveTextContent("Linear unavailable");
      await userEvent.fill(screen.getByRole("textbox", { name: "Title" }), "Lost");
      await expect.element(screen.getByRole("button", { name: "Create issue" })).toBeDisabled();
      await userEvent.keyboard("{Control>}{Enter}{/Control}");
      expect(state.createInTracker).not.toHaveBeenCalled();
    } finally {
      localStorage.clear();
    }
  });

  it("lets Yunoo be picked in the pill while the tracker does not answer", async () => {
    remember(trackerDestinationKey(linear));
    try {
      await using screen = await render(dialog([], true));
      const pill = screen.getByRole("button", { name: "Destination" });
      await expect.element(pill).toHaveTextContent("Loading…");
      await act(() => (pill.element() as HTMLElement).click());
      const yunoo = screen.getByRole("menuitemradio", { name: "Yunoo" });
      await expect.element(yunoo).toBeInTheDocument();
      await act(() => (yunoo.element() as HTMLElement).click());
      await expect.element(pill).toHaveTextContent("Yunoo");
      await userEvent.fill(screen.getByRole("textbox", { name: "Title" }), "Mine");
      await expect.element(screen.getByRole("button", { name: "Create issue" })).toBeEnabled();
    } finally {
      localStorage.clear();
    }
  });

  it("files in the tracker with Cmd+Enter, and again after Create and create another", async () => {
    remember(trackerDestinationKey(linear));
    state.createInTracker.mockReset();
    state.createInTracker.mockResolvedValue({ _tag: "Success", value: { displayKey: "YB-1" } });
    try {
      await using screen = await render(dialog([linear], false));
      const title = screen.getByRole("textbox", { name: "Title" });
      await userEvent.fill(title, "First");
      await userEvent.keyboard("{Meta>}{Shift>}{Enter}{/Shift}{/Meta}");
      await vi.waitFor(() => expect(state.createInTracker).toHaveBeenCalledTimes(1));
      // The state and assignee left alone are not sent as the tracker's "default" or "none".
      expect(state.createInTracker.mock.calls[0]?.[0].input).toMatchObject({
        title: "First",
        assignees: [],
      });
      expect(state.createInTracker.mock.calls[0]?.[0].input).not.toHaveProperty("state");
      await expect.element(title).toHaveValue("");

      await userEvent.fill(title, "Second");
      await userEvent.keyboard("{Control>}{Enter}{/Control}");
      await vi.waitFor(() => expect(state.createInTracker).toHaveBeenCalledTimes(2));
    } finally {
      localStorage.clear();
    }
  });

  it("sends a state named default and an assignee named none as picked", async () => {
    remember(trackerDestinationKey(linear));
    state.createInTracker.mockReset();
    state.createInTracker.mockResolvedValue({ _tag: "Success", value: { displayKey: "YB-2" } });
    try {
      await using screen = await render(dialog([linear], false));
      await userEvent.fill(screen.getByRole("textbox", { name: "Title" }), "Picks");
      await act(() =>
        (screen.getByRole("button", { name: "Status" }).element() as HTMLElement).click(),
      );
      await act(() =>
        (screen.getByRole("menuitemradio", { name: "default" }).element() as HTMLElement).click(),
      );
      await act(() =>
        (screen.getByRole("button", { name: "Assignee" }).element() as HTMLElement).click(),
      );
      await act(() =>
        (screen.getByRole("menuitemradio", { name: "none" }).element() as HTMLElement).click(),
      );
      await userEvent.keyboard("{Control>}{Enter}{/Control}");
      await vi.waitFor(() => expect(state.createInTracker).toHaveBeenCalledTimes(1));
      expect(state.createInTracker.mock.calls[0]?.[0].input).toMatchObject({
        state: "default",
        assignees: ["none"],
      });
    } finally {
      localStorage.clear();
    }
  });

  it("files in the tracker from the new design's popup, and again after create another", async () => {
    remember(trackerDestinationKey(linear));
    state.createInTracker.mockReset();
    state.createInTracker.mockResolvedValue({ _tag: "Success", value: { displayKey: "YB-3" } });
    try {
      await using screen = await render(<NewDesignFrame>{dialog([linear], false)}</NewDesignFrame>);
      const title = screen.getByRole("textbox", { name: "Title" });
      await userEvent.fill(title, "First");
      const press = (role: "button" | "menuitem", name: string | RegExp) =>
        act(() => (screen.getByRole(role, { name }).element() as HTMLElement).click());
      await press("button", "More ways to create");
      await press("menuitem", /^Create and create another/);
      await vi.waitFor(() => expect(state.createInTracker).toHaveBeenCalledTimes(1));
      await expect.element(title).toHaveValue("");
      await userEvent.fill(title, "Second");
      await userEvent.keyboard("{Control>}{Enter}{/Control}");
      await vi.waitFor(() => expect(state.createInTracker).toHaveBeenCalledTimes(2));
      expect(state.createInTracker.mock.lastCall?.[0].input).toMatchObject({ title: "Second" });
    } finally {
      localStorage.clear();
    }
  });
});
