import type { Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const environmentId = "env" as EnvironmentId;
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
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  }) satisfies Bot;
const hugo = bot("hugo", "Hugo");
const milo = bot("milo", "Milo");

const state = vi.hoisted(() => ({
  shells: [] as ReadonlyArray<object>,
  status: "live" as string,
  unreachable: false,
  start: vi.fn(async () => {}),
}));

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentBots: (() => ({
    entries: [hugo, milo].map((entry) => ({ environmentId, bot: entry })),
    loaded: true,
    answered: true,
  })) as never,
}));
vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useVisibleThreadShells: (() => state.shells) as never,
}));
vi.mock(import("~/state/shell"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentShellStatus: (() => state.status) as never,
}));
vi.mock(import("~/state/environments"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironment: (() => ({ label: "macbook" })) as never,
}));
vi.mock(import("~/state/presentation"), async (importOriginal) => {
  const actual = await importOriginal();
  const { Atom } = await import("effect/reactivity");
  return {
    ...actual,
    environmentUnreachableAtom: (() =>
      Atom.make(state.unreachable)) as typeof actual.environmentUnreachableAtom,
  };
});
vi.mock(import("~/hooks/useStartBotThread"), () => ({
  useStartBotThread: () => ({ start: state.start, ready: true }),
}));

import { useComposerDraftStore } from "~/composerDraftStore";
import { BotHome } from "./BotHome";

const chat = (id: string, botId: BotId) => ({
  id,
  environmentId,
  archivedAt: null,
  deletedAt: null,
  createdAt: "2026-12-12T00:00:00.000Z",
  lineage: {},
  source: { botId, creationSource: "web" },
});

/** Each test starts from a live machine with no thread or draft. */
function reset() {
  state.shells = [];
  state.status = "live";
  state.unreachable = false;
  state.start.mockClear();
  useComposerDraftStore.setState({ draftThreadsByThreadKey: {}, draftsByThreadKey: {} });
}

it("opens the bot's chat when it has one", async () => {
  reset();
  state.shells = [chat("chat-1", hugo.id)];
  await using screen = await render(<BotHome environmentId={environmentId} botId="hugo" />);
  await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/env/chat-1"));
  expect(state.start).not.toHaveBeenCalled();
});

it("reopens the bot's draft that holds unsent text instead of a new one", async () => {
  reset();
  useComposerDraftStore.setState({
    draftThreadsByThreadKey: {
      "draft-1": { environmentId, botId: hugo.id, createdAt: "2026-12-12T00:00:00.000Z" },
    } as never,
    draftsByThreadKey: {
      "draft-1": {
        prompt: "Split the year tab",
        images: [],
        files: [],
        persistedAttachments: [],
        terminalContexts: [],
        previewAnnotations: [],
        reviewComments: [],
        threadContexts: [],
        environmentContexts: [],
        replyTo: null,
      },
    } as never,
  });
  await using screen = await render(<BotHome environmentId={environmentId} botId="hugo" />);
  await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/draft/draft-1"));
  expect(state.start).not.toHaveBeenCalled();
});

it("opens a new thread for each bot without a chat, even when the page stays mounted", async () => {
  reset();
  await using screen = await render(<BotHome environmentId={environmentId} botId="hugo" />);
  await vi.waitFor(() => expect(state.start).toHaveBeenCalledTimes(1));
  await screen.rerender(<BotHome environmentId={environmentId} botId="milo" />);
  await vi.waitFor(() => expect(state.start).toHaveBeenCalledTimes(2));
  expect(state.start.mock.calls.map((call) => call.at(0))).toMatchObject([
    { bot: { id: "hugo" } },
    { bot: { id: "milo" } },
  ]);
});

it("shows the bot and its Settings while its machine is not in sync, and says when it is offline", async () => {
  reset();
  state.status = "connecting";
  await using screen = await render(<BotHome environmentId={environmentId} botId="hugo" />);
  await expect.element(screen.getByText("Hugo")).toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();
  expect(state.start).not.toHaveBeenCalled();

  state.unreachable = true;
  await using offline = await render(<BotHome environmentId={environmentId} botId="milo" />);
  await expect
    .element(offline.getByText("macbook is disconnected. Milo's chat opens once it is back."))
    .toBeInTheDocument();
  await offline.getByRole("button", { name: "Settings" }).click();
  expect(offline.router?.state.location.pathname).toBe("/bots/env/milo/profile");
});
