import { act, type ReactElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

type RowProps = {
  readonly title: string;
  readonly checked?: boolean;
  readonly disabled?: boolean;
  readonly onPress?: () => void;
};
type PillProps = {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
};
const state = vi.hoisted(() => ({
  canWrite: true,
  refName: "main",
  folder: "/pottery",
  ran: [] as object[],
}));
const Box = vi.hoisted(() => (props: { readonly children?: ReactNode }) => (
  <div>{props.children}</div>
));

vi.mock("react-native", () => ({ View: Box, Platform: { OS: "ios" } }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: () => {}, isFocused: () => true }),
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: Box }));
vi.mock("../../features/threads/LinkedPullRequestList", () => ({}));
vi.mock("../../features/threads/git/useGitOverview", () => ({}));
vi.mock("../../features/threads/git/useGitBranches", () => ({}));
vi.mock("../../features/threads/thread-inspector-navigation", () => ({
  useReturnToThread: () => () => {},
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({
    data: {
      refName: state.refName,
      isDefaultRef: false,
      workingTree: {
        files: [
          { path: "src/kiln.ts", insertions: 4, deletions: 1 },
          { path: "notes.md", insertions: 2, deletions: 0 },
        ],
      },
    },
    error: null,
    isPending: false,
    refresh: () => {},
  }),
}));
vi.mock("../../state/vcs", () => ({ vcsEnvironment: { status: () => null } }));
vi.mock("../../state/use-thread-selection", () => ({
  useThreadSelection: () => ({
    selectedThread: { environmentId: "environment" },
    selectedThreadProject: null,
  }),
}));
vi.mock("../../state/use-selected-thread-worktree", () => ({
  useSelectedThreadWorktree: () => ({ selectedThreadCwd: state.folder }),
}));
vi.mock("../../state/use-selected-thread-git-state", () => ({
  useSelectedThreadGitState: () => ({ gitOperationLabel: null }),
}));
vi.mock("../../state/use-selected-thread-git-actions", () => ({
  useSelectedThreadGitActions: () => ({
    canWriteSourceControl: state.canWrite,
    canCreateFeatureBranch: state.canWrite,
    onRunSelectedThreadGitAction: async (input: object) => {
      state.ran.push(input);
      return null;
    },
  }),
}));
vi.mock("../NdHeader", () => ({ NdIconButton: () => null }));
vi.mock("../NdIcon", () => ({ NdIcon: () => null }));
vi.mock("../NdText", () => ({ NdText: Box }));
vi.mock("../review/CodeFile", () => ({ LineCounts: () => null }));
vi.mock("../NdPill", () => ({
  NdPill: (props: PillProps) => (
    <button type="button" disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../NdRow", () => ({
  NdRowIcon: Box,
  NdSectionTitle: Box,
  NdRow: (props: RowProps) => (
    <button
      type="button"
      aria-pressed={props.checked}
      disabled={props.disabled}
      onClick={props.onPress}
    >
      {props.title}
    </button>
  ),
}));
vi.mock("./LinkedPullRequestRow", () => ({}));
vi.mock("./RepositoryRows", () => ({}));
vi.mock("./NdRouteSheet", () => ({
  NdField: () => null,
  SheetNote: Box,
  NdFormSheet: (props: {
    readonly title: string;
    readonly children?: ReactNode;
    readonly footer?: ReactNode;
  }) => (
    <section>
      <h1>{props.title}</h1>
      {props.children}
      {props.footer}
    </section>
  ),
}));

import { NdGitCommitSheet, NdGitConfirmSheet } from "./GitSheets";

const thread = { environmentId: "environment", threadId: "thread" };

function open(sheet: ReactElement) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.createElement("div");
  const root = createRoot(page);
  act(() => root.render(sheet));
  const button = (label: string) =>
    [...page.querySelectorAll("button")].find((candidate) => candidate.textContent === label)!;
  return {
    page,
    button,
    press: (label: string) => act(async () => button(label).click()),
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

beforeEach(() => {
  state.canWrite = true;
  state.folder = "/pottery";
  state.ran = [];
});

it("commits only the files left ticked, on the branch the sheet showed", async () => {
  using sheet = open(<NdGitCommitSheet params={thread} />);
  await sheet.press("notes.md");
  expect(sheet.button("notes.md").getAttribute("aria-pressed")).toBe("false");
  await sheet.press("Commit changes");
  expect(state.ran).toEqual([
    expect.objectContaining({
      action: "commit",
      featureBranch: false,
      expectedBranch: "main",
      filePaths: ["src/kiln.ts"],
    }),
  ]);
});

it("offers no commit once every file is left out", async () => {
  // A commit that did not go through keeps what was ticked in its folder.
  state.folder = "/glazes";
  using sheet = open(<NdGitCommitSheet params={thread} />);
  await sheet.press("Deselect all");
  expect(sheet.button("Commit changes").disabled).toBe(true);
  expect(sheet.button("Commit on a new branch").disabled).toBe(true);
});

it("asks before pushing to the default branch, and says which", async () => {
  using sheet = open(<NdGitConfirmSheet params={{ ...thread, confirmAction: "push" }} />);
  expect(sheet.page.textContent).toContain('"main"');
  expect(state.ran).toEqual([]);
  await sheet.press("Push to main");
  expect(state.ran).toEqual([{ action: "push", expectedBranch: "main" }]);
});

it("leaves both answers out of reach of a connection that cannot write", () => {
  state.canWrite = false;
  using sheet = open(<NdGitConfirmSheet params={{ ...thread, confirmAction: "push" }} />);
  expect([...sheet.page.querySelectorAll("button")].every((button) => button.disabled)).toBe(true);
});
