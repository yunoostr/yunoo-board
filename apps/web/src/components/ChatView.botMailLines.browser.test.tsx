import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// Its first transform takes seconds: importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import "~/index.css";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { ASKER, serveBotTeam } from "../../test/botTeam";
import {
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

async function openApp(team: ReturnType<typeof serveBotTeam>) {
  await page.viewport(1280, 800);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const cleanup = new AsyncDisposableStack();
  cleanup.use(installFakeEnvironment(team.threads(), { acceptCommands: true }));
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${ASKER}`] }),
  );
  await router.load();
  cleanup.use(await render(<AppRoot router={router} />, { router: false }));
  await expect.element(page.getByText(/^poster: question/).last()).toBeInTheDocument();
  return {
    path: () => router.state.location.pathname,
    back: () => router.history.back(),
    [Symbol.asyncDispose]: () => cleanup.disposeAsync(),
  };
}

const lines = () =>
  [...document.querySelectorAll<HTMLElement>("[data-bot-mail-line] > button")].map(
    (button) => button.textContent,
  );
const line = (name: RegExp) => page.getByRole("button", { name });
const top = (element: Element) => element.getBoundingClientRect().top;
/** Where an element comes to rest. */
async function rest(element: Element) {
  let before = Number.NaN;
  await expect
    .poll(() => {
      const still = top(element) === before;
      before = top(element);
      return still;
    })
    .toBe(true);
  return before;
}

it("shows mail on one plain line that opens to the whole message", async () => {
  const team = serveBotTeam();
  await using app = await openApp(team);
  team.receive(
    "nour",
    "handoff",
    "ATL-14: open the bookings on Monday (high priority)",
    "Head 1a2b3c4d.\n\nEverything is in [the ticket](https://example.com/atl-14).",
  );
  team.receive(
    "marin",
    "reply",
    "Re: price",
    "It is **24 euros**, see [the poster](https://example.com/poster). Nothing else changes.",
    { forgotten: true },
  );
  await expect.poll(() => lines().length).toBe(2);
  expect(lines()[0]).toMatch(/^Nour hands over: open the bookings on Monday\d/);
  // Read from the thread itself, once the server's mail no longer lists it.
  expect(lines()[1]).toMatch(/^Marin replies: It is 24 euros, see the poster\d/);
  expect(document.querySelector("[data-bot-mail-line] a, [data-bot-mail-line] img")).toBeNull();
  await expect.element(page.getByText("Written by Nour, not by you")).not.toBeInTheDocument();

  await line(/^Nour hands over/).click();
  await expect.element(line(/^Nour hands over/)).toHaveAttribute("aria-expanded", "true");
  await expect.element(page.getByText("Written by Nour, not by you")).toBeVisible();
  await expect
    .element(page.getByText("Subject: ATL-14: open the bookings on Monday (high priority)"))
    .toBeVisible();
  await expect.element(page.getByRole("link", { name: "the ticket" })).toBeVisible();

  // The same from the keyboard, and the focus stays on the line.
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Written by Nour, not by you")).not.toBeInTheDocument();
  await expect.element(line(/^Nour hands over/)).toHaveFocus();

  await line(/^Marin replies/).click();
  await page.getByRole("button", { name: "Open Marin's task" }).click();
  await vi.waitFor(() => expect(app.path()).toBe(`/${ENVIRONMENT_ID}/task-marin`));
});

it("puts calm mail behind one line, and never a question without an answer", async () => {
  const team = serveBotTeam();
  await using _app = await openApp(team);
  team.receive("ines", "reply", "Re: photos", "The six photos are ready.");
  team.receive("marin", "reply", "Re: dates", "The term ends on March 30.");
  team.receive("nour", "reply", "Re: texts", "I fixed two typos in the text.");
  await expect.poll(() => lines().length).toBe(3);
  team.receive("tom", "handoff", "Plan a short link for the poster", "Before Friday.");
  const group = line(/^4 messages: Inès, Marin and 2 others/);
  await expect.element(group).toBeVisible();
  expect(lines()).toHaveLength(1);

  const question = team.receive("hugo", "question", "Places", "Do we keep a place for Ana?");
  await expect.element(page.getByText("Do we keep a place for Ana?")).toBeVisible();
  const card = page.getByRole("region", { name: "Hugo asks Léa" });
  await expect.element(card.getByRole("textbox")).not.toBeInTheDocument();
  expect(lines()).toHaveLength(1);

  await group.click();
  await expect.element(line(/^Marin replies: The term ends on March 30/)).toBeVisible();
  await line(/^Marin replies/).click();
  await expect.element(page.getByText("Written by Marin, not by you")).toBeVisible();

  // Answered while it is read, the question stays there. Those that come next are lines.
  question.answer();
  team.receive("felix", "question", "Paper", "Is matt paper fine?").answer();
  await expect.element(line(/^Félix asks: Is matt paper fine\?/)).toBeVisible();
  await expect.element(page.getByText("Do we keep a place for Ana?")).toBeVisible();
  await expect.element(page.getByText("Written by Hugo, not by you")).toBeVisible();
  await expect.element(card).toMatchTextContent("Léa replied");
  await expect.element(group).toBeVisible();
  await expect.element(page.getByText("Written by Marin, not by you")).toBeVisible();
});

it("moves nothing for someone who scrolled up when the question they read is answered", async () => {
  const team = serveBotTeam({ history: 12 });
  await using _app = await openApp(team);
  const question = team.receive("hugo", "question", "Places", "Do we keep a place for Ana?");
  const read = page.getByText("Do we keep a place for Ana?");
  await expect.element(read).toBeVisible();
  const list = document.querySelector<HTMLElement>(".messages-timeline-scroll")!;
  await rest(read.element());
  await userEvent.wheel(list, { delta: { y: -30 } });
  // Close to the end, where a shorter row would count as being back at it.
  list.scrollTo({ top: list.scrollHeight - list.clientHeight - 60 });
  const before = await rest(read.element());
  question.answer();
  team.say("after", "Yes, we do.");
  await expect.element(page.getByText("Yes, we do.")).toBeInTheDocument();
  expect(Math.abs((await rest(read.element())) - before)).toBeLessThanOrEqual(1);
});

it("keeps a message open, and in its place, through new mail and a visit elsewhere", async () => {
  const team = serveBotTeam({ history: 40 });
  await using app = await openApp(team);
  team.receive("ines", "reply", "Re: photos", "The six photos are ready.");
  team.receive("marin", "reply", "Re: dates", "The term ends on March 30.");
  await expect.poll(() => lines().length).toBe(2);
  await line(/^Marin replies/).click();
  const read = page.getByText("Written by Marin, not by you");
  await expect.element(read).toBeVisible();
  const list = document.querySelector<HTMLElement>(".messages-timeline-scroll")!;
  await userEvent.wheel(list, { delta: { y: -60 } });
  const before = await rest(read.element());
  for (const [index, bot] of ["nour", "tom", "hugo", "felix"].entries()) {
    team.receive(bot, "reply", `Re: ${index}`, "Nothing new on my side.");
  }
  team.say("after", "Thanks, all.");
  await expect.element(line(/^4 messages/)).toBeInTheDocument();
  expect(Math.abs((await rest(read.element())) - before)).toBeLessThanOrEqual(1);

  await page.getByRole("button", { name: "Open Marin's task" }).click();
  await expect.element(read).not.toBeInTheDocument();
  app.back();
  await expect.element(read).toBeVisible();
  await expect.element(line(/^Marin replies/)).toHaveAttribute("aria-expanded", "true");
});
