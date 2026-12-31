import {
  type Bot,
  type BotId,
  DEFAULT_CLIENT_SETTINGS,
  type EnvironmentId,
} from "@yunoo/contracts";
import { useRouterState } from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";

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
  snapshot: true,
  shells: [] as ReadonlyArray<object>,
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
  useEnvironmentShellHasSnapshot: () => state.snapshot,
}));
vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useVisibleThreadShells: ((enabled: boolean) => (enabled ? state.shells : [])) as never,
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

import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { BotHome } from "./BotHome";

/** Each test starts from a live machine where no bot has a main chat yet. */
function reset() {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, newDesignEnabled: true });
  state.status = "live";
  state.unreachable = false;
  state.mainThreads = new Map();
  state.failOpen = false;
  state.snapshot = true;
  state.shells = [];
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

/** A thread of Hugo's where something was said. */
const talk = {
  id: "talk",
  title: "Talk",
  environmentId,
  projectId: "pottery",
  createdAt: "2026-12-10T10:00:00.000Z",
  settledAt: null,
  archivedAt: null,
  deletedAt: null,
  pinnedAt: null,
  snoozedUntil: null,
  latestRun: null,
  latestUserMessageAt: "2026-12-10T10:00:00.000Z",
  runtime: null,
  pullRequests: [],
  source: { botId: hugo.id, latestVisibleMessage: null, deletedAt: null },
  lineage: { parentThreadId: null, relationshipToParent: null },
};
const hugoHome = <BotHome environmentId={environmentId} botId="hugo" />;

it("leads to the conversation there is once the threads of an opened bot arrive", async () => {
  reset();
  state.status = "connecting";
  state.snapshot = false;
  await using screen = await render(hugoHome);
  await act(() => screen.router?.navigate({ to: "/", state: { opensBot: true } }));
  await expect.element(screen.getByText("Hugo")).toBeInTheDocument();
  state.snapshot = true;
  state.shells = [talk];
  await screen.rerender(<BotHome environmentId={environmentId} botId="hugo" />);
  await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/env/talk"));
  // No Home was made on the way.
  expect(state.open).not.toHaveBeenCalled();
});

it("makes no Home while the page of an opened bot gives way to the conversation", async () => {
  reset();
  state.shells = [talk];
  // As in the app, the page stays until the next one is ready, and the address changes before.
  function Page() {
    const path = useRouterState({
      select: ({ location, resolvedLocation }) => (resolvedLocation ?? location).pathname,
    });
    return path === "/bots" ? hugoHome : null;
  }
  await using screen = await render(<Page />);
  await act(() => screen.router?.navigate({ to: "/bots", state: { opensBot: true } }));
  await vi.waitFor(() => expect(screen.router?.state.resolvedLocation?.pathname).toBe("/env/talk"));
  expect(state.open).not.toHaveBeenCalled();
});

it("opens Home itself from a link to it, or when the bot has no conversation", async () => {
  reset();
  state.shells = [talk];
  await using linked = await render(hugoHome);
  await vi.waitFor(() => expect(linked.router?.state.location.pathname).toBe("/env/main-hugo"));
  await linked.unmount();

  state.shells = [{ ...talk, latestUserMessageAt: null }];
  state.status = "connecting";
  state.snapshot = false;
  await using opened = await render(hugoHome);
  await act(() => opened.router?.navigate({ to: "/", state: { opensBot: true } }));
  state.status = "live";
  state.snapshot = true;
  await opened.rerender(<BotHome environmentId={environmentId} botId="hugo" />);
  await vi.waitFor(() => expect(opened.router?.state.location.pathname).toBe("/env/main-hugo"));
});
