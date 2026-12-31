import { EnvironmentId, ProjectId } from "@yunoo/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const NO_LINEAR = {
  hasCopy: false,
  isReading: false,
  isPending: false,
  holdsList: false,
  issues: [] as ReadonlyArray<object>,
};
const world = vi.hoisted(() => ({
  linear: {} as object,
  pulls: {} as object,
}));
vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mFallback };
});
vi.mock("../../state/queries", () => ({
  useComposerPathSearch: () => ({ entries: [], isPending: false }),
  useComposerPullRequestSearch: () => world.pulls,
  useThreadSearch: () => undefined,
}));
vi.mock("../../state/linearIssueSearch", () => ({ useLinearIssueSearch: () => world.linear }));
vi.mock("../../state/use-composer-drafts", () => ({
  getComposerDraftSnapshot: vi.fn(),
  setComposerDraftContext: vi.fn(),
  useComposerDraftSelection: () => null,
}));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "context-id" }));
vi.mock("../../state/server", () => ({
  serverEnvironment: { providersValueAtom: vi.fn(), refreshProviders: Symbol("refresh") },
}));

import { useComposerCommandMenu } from "./use-composer-command-menu";

const URL = "https://linear.app/acme/issue/ENG-12/prepare-the-oven?a=1&b=2";
const LINEAR = {
  ...NO_LINEAR,
  hasCopy: true,
  issues: [{ identifier: "ENG-12", title: "Prepare the oven", url: URL, status: null }],
};
const PULLS = {
  entries: [
    {
      projectId: "project",
      provider: "github",
      host: "github.com",
      repository: "acme/kiln",
      number: 45,
      title: "Oven hours",
      url: "https://github.com/acme/kiln/pull/45",
      headBranch: "a",
      baseBranch: "main",
      state: "merged",
      isDraft: false,
    },
  ],
  isPending: false,
  error: null,
};

let root: Root;
let menu: ReturnType<typeof useComposerCommandMenu>;
const written = vi.fn();
function Probe(props: { readonly draft: string; readonly repository: string | null }) {
  menu = useComposerCommandMenu({
    draftMessage: props.draft,
    ownerKey: "draft",
    environmentId: EnvironmentId.make("env"),
    projectCwd: null,
    pullRequestProjectId: ProjectId.make("project"),
    pullRequestRepository: props.repository,
    selectedProviderStatus: null,
    hasThread: true,
    hasCompactableConversation: false,
    onChangeDraftMessage: written,
    onOpenModelPicker: () => {},
  });
  return null;
}
const type = (draft: string, repository: string | null = "acme/kiln") =>
  act(async () => root.render(<Probe key={draft} draft={draft} repository={repository} />));
const listed = () => menu.items.map(({ label }) => label);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  world.linear = LINEAR;
  world.pulls = PULLS;
  written.mockReset();
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it.each([
  { draft: "see #", labels: ["ENG-12", "#45"] },
  { draft: "see #oven", labels: ["ENG-12", "#45"] },
  { draft: "see #ENG-12", labels: ["ENG-12", "#45"] },
  { draft: "see #12", labels: ["#45", "ENG-12"] },
])("lists $draft with the likeliest kind first", async ({ draft, labels }) => {
  await type(draft);
  expect(listed()).toEqual(labels);
});

it("writes the whole address of the chosen issue in place of the “#”", async () => {
  await type("see #oven");
  await act(async () => menu.onSelect(menu.items[0]!));
  expect(written).toHaveBeenCalledExactlyOnceWith(`see ${URL} `);
});

it("lists pull requests alone, as before, without Linear", async () => {
  world.linear = NO_LINEAR;
  await type("#");
  expect(listed()).toEqual(["#45"]);
  expect(menu).toMatchObject({ isLoading: false, error: null, linear: { readingAt: null } });

  await type("#oven", null);
  expect(menu.error).toBe("Pull requests are unavailable for this project.");
});

it("shows nothing before Linear's first answer is there or late", async () => {
  world.linear = { ...NO_LINEAR, isPending: true, holdsList: true };
  await type("#");
  expect(menu).toMatchObject({ items: [], isLoading: true, error: null });
});

it("says where the issues being read will be, and what was not found", async () => {
  world.linear = { ...NO_LINEAR, isReading: true, isPending: true };
  await type("#ov");
  expect(menu.linear.readingAt).toBe("start");
  await type("#4");
  expect(menu.linear.readingAt).toBe("end");

  world.linear = { ...LINEAR, issues: [] };
  world.pulls = { ...PULLS, entries: [] };
  await type("#zz");
  expect(menu.error).toBe("No issue or pull request matches zz.");
  await type("#zz", null);
  expect(menu.error).toBe("No Linear issue matches zz.");
  await type("#", null);
  expect(menu.error).toBe("No Linear issues found.");
});

it.each([
  { draft: "see #12", late: "pull requests", ids: ["#45", "ENG-12"] },
  { draft: "see #oven", late: "issues", ids: ["ENG-12", "#45"] },
])("says that late $late have just moved the rows of $draft", async ({ draft, late, ids }) => {
  vi.useFakeTimers();
  try {
    if (late === "issues") world.linear = { ...NO_LINEAR, isPending: true };
    else world.pulls = { ...PULLS, entries: [], isPending: true };
    await type(draft);
    expect(listed()).toEqual([ids[1]]);
    expect(menu.linear.hasJustLanded).toBe(false);

    Object.assign(world, { linear: LINEAR, pulls: PULLS });
    await type(draft);
    expect(listed()).toEqual(ids);
    expect(menu.linear.hasJustLanded).toBe(true);
    await act(async () => vi.advanceTimersByTime(400));
    expect(menu.linear.hasJustLanded).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("takes a press at once when a late answer only adds rows below", async () => {
  world.pulls = { ...PULLS, entries: [], isPending: true };
  await type("see #oven");
  world.pulls = PULLS;
  await type("see #oven");
  expect(listed()).toEqual(["ENG-12", "#45"]);
  expect(menu.linear.hasJustLanded).toBe(false);
});
