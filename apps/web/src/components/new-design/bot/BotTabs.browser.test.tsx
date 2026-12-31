import type { BotThread } from "@yunoo/client-runtime/state/botStatus";
import {
  type Bot,
  type BotId,
  type BotMemoryPath,
  type BotMessage,
  BotMessageId,
  type EnvironmentId,
  ProjectId,
  ThreadId,
} from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";

const HOME = "home" as EnvironmentId;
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
const felix = bot("felix", "Felix");
const nour = bot("nour", "Nour");

const texts: Record<string, string> = {
  "MEMORY.md":
    "- [Ten seats](memory/2026-12-10-ten-seats.md)\n- [No cents](memory/2026-12-09-no-cents.md)",
  "memory/2026-12-10-ten-seats.md": "# Ten seats\n\nAn evening class has ten seats.",
  "memory/2026-12-09-no-cents.md": "A price is written without cents.",
};
vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useBotMemory: (_environment, _bot, path) =>
    ({ data: texts[path as string] ?? null, error: null }) as never,
}));
vi.mock(import("~/state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: () => true,
}));

import { parseMemoryIndex } from "../../bots/botProfile.logic";
import { BotExchanges } from "./BotExchanges";
import { botExchanges } from "./botExchanges.logic";
import { BotMemory } from "./BotMemory";
import { BotThreads } from "./BotThreads";

const thread = (id: string, title: string): BotThread =>
  ({
    id: ThreadId.make(id),
    environmentId: HOME,
    projectId: ProjectId.make("shop"),
    title,
    source: { latestVisibleMessage: null },
    runtime: null,
    pullRequests: [],
    latestRun: null,
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  }) as never;

it("finds a thread by its name", async () => {
  await using screen = await render(
    <BotThreads
      environmentId={HOME}
      bot={felix}
      threads={[thread("a", "Price page"), thread("b", "Sign-up page")]}
    />,
  );
  await expect.element(screen.getByRole("button", { name: "New thread" })).toBeVisible();
  const search = screen.getByRole("searchbox", { name: "Search threads" });
  await search.fill("PRICE");
  await expect.element(screen.getByText("Price page")).toBeVisible();
  await expect.element(screen.getByText("Sign-up page")).not.toBeInTheDocument();
  await search.fill("kiln");
  await expect.element(screen.getByText("No thread has this name.")).toBeVisible();
});

it("unfolds an exchange to what each bot wrote, and links its thread", async () => {
  const question: BotMessage = {
    id: BotMessageId.make("price"),
    type: "question",
    fromBotId: felix.id,
    fromThreadId: ThreadId.make("a"),
    toBotId: nour.id,
    toThreadId: ThreadId.make("n"),
    subject: "Is the price right?",
    body: "I am about to write 24 euros.",
    links: {},
    inReplyTo: null,
    exchangeId: BotMessageId.make("price"),
    createdAt: "2026-12-11T09:00:00.000Z",
    status: "answered",
  };
  const answer: BotMessage = {
    ...question,
    id: BotMessageId.make("answer"),
    type: "reply",
    fromBotId: nour.id,
    toBotId: felix.id,
    body: "Yes, clay included.",
    inReplyTo: question.id,
    createdAt: "2026-12-11T10:00:00.000Z",
    status: "delivered",
  };
  await using screen = await render(
    <BotExchanges
      environmentId={HOME}
      bot={felix}
      feed={botExchanges([thread("a", "Price page")], [question, answer], felix.id)}
      bots={[felix, nour]}
      loaded
    />,
  );
  const row = screen.getByRole("button", { name: "Is the price right?", exact: false });
  await expect.element(row).toHaveAttribute("aria-expanded", "false");
  await row.click();
  await expect.element(screen.getByText("I am about to write 24 euros.")).toBeVisible();
  await expect.element(screen.getByText("Yes, clay included.")).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Open thread" })).toBeVisible();
  await screen.getByRole("button", { name: "Received" }).click();
  await expect.element(screen.getByText("Nothing matches these filters.")).toBeVisible();
  // When its threads began and ended is still there, apart from the mail.
  await screen.getByRole("button", { name: "All types" }).click();
  await page.getByRole("menuitemradio", { name: "Threads started and finished" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Price page", exact: false }))
    .toBeVisible();
});

it("says which answer the person wrote in place of the bot", async () => {
  const question: BotMessage = {
    id: BotMessageId.make("price"),
    type: "question",
    fromBotId: felix.id,
    fromThreadId: ThreadId.make("a"),
    toBotId: nour.id,
    toThreadId: ThreadId.make("n"),
    subject: "Is the price right?",
    body: "I am about to write 24 euros.",
    links: {},
    inReplyTo: null,
    exchangeId: BotMessageId.make("price"),
    createdAt: "2026-12-11T09:00:00.000Z",
    status: "answered",
  };
  const answer: BotMessage = {
    ...question,
    id: BotMessageId.make("answer"),
    type: "reply",
    fromBotId: nour.id,
    fromThreadId: ThreadId.make("n"),
    toBotId: felix.id,
    toThreadId: ThreadId.make("a"),
    body: "Yes, clay included.",
    inReplyTo: question.id,
    status: "delivered",
    fromOwner: true,
  };
  await using screen = await render(
    <BotExchanges
      environmentId={HOME}
      bot={felix}
      feed={botExchanges([thread("a", "Price page")], [question, answer], felix.id)}
      bots={[felix, nour]}
      loaded
    />,
  );
  await screen.getByRole("button", { name: "Is the price right?", exact: false }).click();
  await expect.element(screen.getByText("Written by you, in place of Nour")).toBeVisible();
});

it("opens on the latest note, and on the index when asked", async () => {
  const index = texts["MEMORY.md"]!;
  await using screen = await render(
    <BotMemory
      environmentId={HOME}
      bot={felix}
      memory={{ data: index, error: null } as never}
      notes={parseMemoryIndex(index)}
      folder="/home/me/.yunoo/bots/felix"
      initialPath={null as BotMemoryPath | null}
    />,
  );
  await expect.element(screen.getByText("An evening class has ten seats.")).toBeVisible();
  // The heading of the file is not said twice.
  expect(screen.getByRole("heading", { name: "Ten seats" }).elements()).toHaveLength(1);
  await screen.getByRole("button", { name: "No cents", exact: false }).click();
  await expect.element(screen.getByText("A price is written without cents.")).toBeVisible();
  await screen.getByRole("button", { name: "The index" }).click();
  const text = screen.getByRole("article", { name: "The index" });
  await expect.element(text.getByText("No cents")).toBeVisible();
  expect(text.getByRole("link").elements()).toHaveLength(0);
});
