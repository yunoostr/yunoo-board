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
  status: "live" as string,
  unreachable: false,
  // Each bot's main chat as the server knows it; `open` names one for a bot that has none.
  mainThreads: new Map<string, string>(),
  failOpen: false,
  open: vi.fn(),
}));

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentBots: (() => ({
    entries: [hugo, milo].map((entry) => ({
      environmentId,
      bot: { ...entry, mainThreadId: state.mainThreads.get(entry.id) },
    })),
    loaded: true,
    answered: true,
  })) as never,
}));
vi.mock(import("~/state/use-atom-command"), () => ({
  useAtomCommand: (() =>
    async ({ input }: { input: { id: string } }) => {
      state.open(input.id);
      if (state.failOpen) return { _tag: "Failure" };
      const threadId = state.mainThreads.get(input.id) ?? `main-${input.id}`;
      state.mainThreads.set(input.id, threadId);
      return { _tag: "Success", value: { threadId } };
    }) as never,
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

import { BotHome } from "./BotHome";

/** Each test starts from a live machine where no bot has a main chat yet. */
function reset() {
  state.status = "live";
  state.unreachable = false;
  state.mainThreads = new Map();
  state.failOpen = false;
  state.open.mockClear();
}

it("opens the main chat the server names, even when it is not among the loaded threads", async () => {
  reset();
  // A chat settled long ago: the app loaded none of the bot's threads.
  state.mainThreads.set("hugo", "chat-1");
  await using screen = await render(<BotHome environmentId={environmentId} botId="hugo" />);
  await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/env/chat-1"));
  expect(state.open.mock.calls).toEqual([["hugo"]]);
});

it("asks the server on each visit, which creates a new bot's chat once and opens it again", async () => {
  reset();
  await using first = await render(<BotHome environmentId={environmentId} botId="hugo" />);
  await vi.waitFor(() => expect(first.router?.state.location.pathname).toBe("/env/main-hugo"));
  await first.unmount();

  await using again = await render(<BotHome environmentId={environmentId} botId="hugo" />);
  await vi.waitFor(() => expect(again.router?.state.location.pathname).toBe("/env/main-hugo"));
  // Each visit asks: the server replaces a chat that was deleted or moved.
  expect(state.open.mock.calls).toEqual([["hugo"], ["hugo"]]);
});

it("asks for each bot once, even when the page stays mounted", async () => {
  reset();
  state.status = "connecting";
  await using screen = await render(<BotHome environmentId={environmentId} botId="hugo" />);
  await screen.rerender(<BotHome environmentId={environmentId} botId="milo" />);
  expect(state.open).not.toHaveBeenCalled();
  state.failOpen = true;
  state.status = "live";
  await screen.rerender(<BotHome environmentId={environmentId} botId="milo" />);
  await expect.element(screen.getByText("Milo's chat could not be opened.")).toBeInTheDocument();
  await screen.rerender(<BotHome environmentId={environmentId} botId="milo" />);
  expect(state.open.mock.calls).toEqual([["milo"]]);
});

it("shows the bot and its Settings while its machine is not in sync, and says when it is offline", async () => {
  reset();
  state.status = "connecting";
  await using screen = await render(<BotHome environmentId={environmentId} botId="hugo" />);
  await expect.element(screen.getByText("Hugo")).toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();
  expect(state.open).not.toHaveBeenCalled();

  state.unreachable = true;
  await using offline = await render(<BotHome environmentId={environmentId} botId="milo" />);
  await expect
    .element(offline.getByText("macbook is disconnected. Milo's chat opens once it is back."))
    .toBeInTheDocument();
  await offline.getByRole("button", { name: "Settings" }).click();
  expect(offline.router?.state.location.pathname).toBe("/bots/env/milo/profile");
});
