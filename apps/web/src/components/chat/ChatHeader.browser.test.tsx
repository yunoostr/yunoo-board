import { type Bot, type BotId, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

const persisted = vi.hoisted(() => ({ title: "" }));
const openMenu = vi.hoisted(() => vi.fn());
vi.mock(import("../../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
}));
vi.mock(import("../../state/use-orchestration-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOrchestrationCommand: (() =>
    async ({ input }: { input: { title: string } }) => {
      persisted.title = input.title;
      return { _tag: "Success" };
    }) as never,
}));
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
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
} satisfies Bot;
const shells = vi.hoisted(() => ({ list: [] as ReadonlyArray<object> }));
vi.mock(import("../../state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useBotsOf: (environmentId: EnvironmentId | null) => ({
    environmentId,
    bots: environmentId === null ? [] : [hugo],
    loaded: true,
  }),
}));
vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useVisibleThreadShells: (() => shells.list) as never,
}));
vi.mock(import("~/hooks/useThreadActionMenu"), () => ({
  useThreadActionMenu: () => ({ openMenu, closeMenu: () => {}, readMenu: () => null }),
}));

import { render } from "../../../test/render";
import { ChatHeader } from "./ChatHeader";

function header(title: string, threadBotId: BotId | null = null) {
  return (
    <>
      <ChatHeader
        threadBotId={threadBotId}
        activeThreadEnvironmentId={EnvironmentId.make("environment")}
        activeThreadId={ThreadId.make("thread")}
        activeThreadTitle={title}
        isServerThread
        activeProject={null}
        parentThreadLink={null}
        onOpenThread={() => {}}
        rightPanelOpen={false}
        onNewThreadInProject={() => {}}
      />
      <div tabIndex={0}>Outside rename</div>
    </>
  );
}

it.each(["blur", "Enter"] as const)(
  "preserves a concurrent title update when an untouched rename ends with %s",
  async (finish) => {
    persisted.title = "New thread";
    await using screen = await render(header(persisted.title));
    await screen.getByRole("button", { name: "Thread actions for New thread" }).dblClick();
    const input = screen.getByRole("textbox", { name: "Thread title" });
    await expect.element(input).toHaveValue("New thread");

    persisted.title = "Fix login redirect";
    await screen.rerender(header(persisted.title));
    openMenu.mockClear();
    const outside = screen.getByText("Outside rename");
    if (finish === "Enter") await userEvent.keyboard("{Enter}");
    else await outside.click();

    await expect.element(input).not.toBeInTheDocument();
    await expect
      .element(
        finish === "Enter"
          ? screen.getByRole("button", { name: "Thread actions for Fix login redirect" })
          : outside,
      )
      .toHaveFocus();
    expect(openMenu).not.toHaveBeenCalled();
    expect(persisted.title).toBe("Fix login redirect");

    await screen.rerender(header(persisted.title));
    await screen.getByRole("button", { name: "Thread actions for Fix login redirect" }).dblClick();
    await screen.getByRole("textbox", { name: "Thread title" }).fill("My edited title");
    persisted.title = "Another concurrent title";
    await screen.rerender(header(persisted.title));
    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByRole("textbox", { name: "Thread title" }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Thread actions for Another concurrent title" }))
      .toHaveFocus();
    expect(persisted.title).toBe("My edited title");
  },
);

it("shows the bot and its Settings on the bot's chat only", async () => {
  const chat = (id: string, createdAt: string) => ({
    id,
    environmentId: "environment",
    archivedAt: null,
    deletedAt: null,
    createdAt,
    latestUserMessageAt: null,
    lineage: {},
    source: { botId: hugo.id, creationSource: "web" },
  });
  shells.list = [
    chat("thread", "2026-12-12T00:00:00.000Z"),
    chat("older", "2026-12-11T00:00:00.000Z"),
  ];
  await using screen = await render(header("Fix the year tab", hugo.id));
  await expect.element(screen.getByRole("link", { name: "Bots" })).toHaveAttribute("href", "/bots");
  await expect
    .element(screen.getByRole("button", { name: "Thread actions for Fix the year tab" }))
    .toHaveTextContent("Hugo");
  await screen.getByRole("button", { name: "Settings" }).click();
  expect(screen.router?.state.location.pathname).toBe("/bots/environment/hugo/profile");

  shells.list = [
    chat("thread", "2026-12-10T00:00:00.000Z"),
    chat("newer", "2026-12-11T00:00:00.000Z"),
  ];
  await screen.rerender(header("Fix the year tab", hugo.id));
  await expect.element(screen.getByRole("link", { name: "Bots" })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Settings" })).not.toBeInTheDocument();
});
