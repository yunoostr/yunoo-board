import { scopeProjectRef, scopeThreadRef } from "@yunoo/client-runtime/environment";
import { type SpaceView, spaceView } from "@yunoo/client-runtime/state/open-space";
import { shownSpaces } from "@yunoo/client-runtime/state/spaces";
import { BotId, EnvironmentId, MessageId, ProjectId, SpaceId, ThreadId } from "@yunoo/contracts";
import { Profiler } from "react";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { formatAssistantCitationForComposer } from "../../composer-logic";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { SidebarDraftBlock, useSidebarDrafts } from "./SidebarDraftBlock";
import { DEFAULT_SIDEBAR_ROW_LAYOUT } from "./sidebarRowLayout";

const NO_TERMINAL_LABELS: ReadonlyMap<string, string> = new Map();

function DraftBlock(props: {
  routeDraftId?: string | null;
  terminalLabels?: ReadonlyMap<string, string>;
  spaces?: SpaceView;
  barBots?: Parameters<typeof useSidebarDrafts>[4];
}) {
  const routeDraftId = props.routeDraftId ?? null;
  const terminalLabels = props.terminalLabels ?? NO_TERMINAL_LABELS;
  const { draftIds, routeDraftComposer } = useSidebarDrafts(
    null,
    routeDraftId,
    terminalLabels,
    props.spaces ?? spaceView(new Map(), null),
    props.barBots,
  );
  return (
    <SidebarDraftBlock
      draftIds={draftIds}
      routeDraftComposer={routeDraftComposer}
      terminalLabels={terminalLabels}
      jumpLabelByDraftId={null}
      projectByKey={new Map()}
      projectDisplayNameByKey={new Map()}
      routeDraftId={routeDraftId}
      layout={DEFAULT_SIDEBAR_ROW_LAYOUT}
      onNavigateToDraft={vi.fn()}
      onDraftContextMenu={vi.fn()}
    />
  );
}

it("keeps draft previews current through edits, promotion and removal", async () => {
  const initial = useComposerDraftStore.getState();
  using _store = {
    [Symbol.dispose]: () => useComposerDraftStore.setState(initial, true),
  };
  useComposerDraftStore.setState({
    draftsByThreadKey: {},
    draftThreadsByThreadKey: {},
    logicalProjectDraftThreadKeyByLogicalProjectKey: {},
  });
  const environmentId = EnvironmentId.make("draft-preview-environment");
  const projectRef = scopeProjectRef(environmentId, ProjectId.make("draft-preview-project"));
  const draftId = DraftId.make("draft-preview");
  const threadId = ThreadId.make("draft-preview-thread");
  const onRender = vi.fn();
  await using screen = await render(
    <Profiler id="draft-block" onRender={onRender}>
      <ul>
        <DraftBlock />
      </ul>
    </Profiler>,
  );
  const row = screen.getByTestId("sidebar-draft-row");
  await expect.element(row).not.toBeInTheDocument();

  await act(() => {
    initial.setProjectDraftThreadId(projectRef, draftId, { threadId });
    initial.setPrompt(draftId, "First draft preview");
  });
  await expect.element(row).toHaveAccessibleName("First draft preview, Unsent draft");

  const rendersBeforeOtherComposer = onRender.mock.calls.length;
  await act(() =>
    initial.setPrompt(scopeThreadRef(environmentId, ThreadId.make("other")), "Other composer"),
  );
  expect(onRender).toHaveBeenCalledTimes(rendersBeforeOtherComposer);
  await act(() => initial.setPrompt(draftId, "Updated draft preview"));
  await expect.element(row).toHaveAccessibleName("Updated draft preview, Unsent draft");

  const quote = "Cache the parsed config per worktree.";
  const citation = formatAssistantCitationForComposer({
    version: 1,
    environmentId,
    threadId: ThreadId.make("source-thread"),
    messageId: MessageId.make("source-message"),
    text: quote,
    start: 0,
    end: quote.length,
    prefix: "",
    suffix: "",
  });
  await act(() => initial.setPrompt(draftId, `${citation}Why per worktree?`));
  await expect.element(row).toHaveAccessibleName(`${quote} Why per worktree?, Unsent draft`);

  await act(() => initial.markDraftThreadPromoting(draftId));
  await expect.element(row).not.toBeInTheDocument();
  await act(() => initial.clearDraftThread(draftId));

  const nextDraftId = DraftId.make("next-draft-preview");
  await act(() => {
    initial.setProjectDraftThreadId(projectRef, nextDraftId, { threadId: ThreadId.make("next") });
    initial.setPrompt(nextDraftId, "Next draft preview");
  });
  await expect.element(row).toHaveAccessibleName("Next draft preview, Unsent draft");
  await act(() => initial.clearDraftThread(nextDraftId));
  await expect.element(row).not.toBeInTheDocument();
});

it("shows a bot's draft in the bot's space and under All, and one without a bot everywhere", async () => {
  const initial = useComposerDraftStore.getState();
  using _store = {
    [Symbol.dispose]: () => useComposerDraftStore.setState(initial, true),
  };
  useComposerDraftStore.setState({
    draftsByThreadKey: {},
    draftThreadsByThreadKey: {},
    logicalProjectDraftThreadKeyByLogicalProjectKey: {},
  });
  const environmentId = EnvironmentId.make("workshop");
  const home = SpaceId.make("home");
  const classes = SpaceId.make("classes");
  const space = (id: SpaceId, name: string | null) => ({
    id,
    name,
    color: "#c8643c",
    icon: null,
    isDefault: name === null,
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  });
  const opened = (spaceId: SpaceId | null) =>
    spaceView(
      new Map([
        [
          environmentId,
          shownSpaces({ spaces: [space(home, null), space(classes, "Classes")], bots: [] }, "Mac"),
        ],
      ]),
      spaceId === null ? null : { environmentId, spaceId },
    );
  const write = (id: string, prompt: string, botId?: BotId) => {
    const projectRef = scopeProjectRef(environmentId, ProjectId.make(id));
    initial.setProjectDraftThreadId(projectRef, DraftId.make(id), {
      threadId: ThreadId.make(id),
    });
    if (botId !== undefined) initial.setDraftThreadContext(DraftId.make(id), { botId });
    initial.setPrompt(DraftId.make(id), prompt);
  };
  write("with-bot", "Order more clay", BotId.make("felix"));
  write("without-bot", "Clean the kiln");
  await using screen = await render(<DraftBlock spaces={opened(classes)} />);
  const ofBot = screen.getByRole("button", { name: /^Order more clay/ });
  const ofNobody = screen.getByRole("button", { name: /^Clean the kiln/ });
  await expect.element(ofNobody).toBeVisible();
  await expect.element(ofBot).not.toBeInTheDocument();
  for (const spaceId of [home, null]) {
    await screen.rerender(<DraftBlock spaces={opened(spaceId)} />);
    await expect.element(ofBot).toBeVisible();
    await expect.element(ofNobody).toBeVisible();
  }
});

it("leaves a chat out of the bots' bar while it is among its bot's tabs", async () => {
  const initial = useComposerDraftStore.getState();
  using _store = {
    [Symbol.dispose]: () => useComposerDraftStore.setState(initial, true),
  };
  useComposerDraftStore.setState({
    draftsByThreadKey: {},
    draftThreadsByThreadKey: {},
    logicalProjectDraftThreadKeyByLogicalProjectKey: {},
  });
  const environmentId = EnvironmentId.make("workshop");
  const botId = BotId.make("felix");
  const projectRef = scopeProjectRef(environmentId, ProjectId.make("pottery"));
  const write = (id: string, prompt: string, options: { readonly tabsOf?: BotId }) => {
    const draftId = DraftId.make(id);
    initial.setLogicalProjectDraftThreadId(id, projectRef, draftId, options);
    initial.setDraftThreadContext(draftId, { botId });
    initial.setPrompt(draftId, prompt);
  };
  write("in-tabs", "Order more clay", { tabsOf: botId });
  write("ordinary", "Clean the kiln", {});
  const bar = (ids: ReadonlyArray<string>) => ({
    entries: ids.map((id) => ({ environmentId, bot: { id } })) as never,
    waiting: [],
  });
  await using screen = await render(<DraftBlock barBots={bar(["felix"])} />);
  const inTabs = screen.getByRole("button", { name: /^Order more clay/ });
  await expect.element(screen.getByRole("button", { name: /^Clean the kiln/ })).toBeVisible();
  await expect.element(inTabs).not.toBeInTheDocument();
  // The bar that lists the threads shows no tabs of a bot that is not open.
  await screen.rerender(<DraftBlock barBots={null} />);
  await expect.element(inTabs).toBeVisible();
  // The bot was deleted, and its tabs with it.
  await screen.rerender(<DraftBlock barBots={bar(["milo"])} />);
  await expect.element(inTabs).toBeVisible();
});
