import { createMemoryHistory } from "@tanstack/react-router";
import { scopedThreadKey } from "@yunoo/client-runtime/environment";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import { expandBotWait } from "~/botWaitPanelStore";
// Its first transform takes seconds: importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { rememberTimelinePosition } from "~/components/chat/timelineScrollAnchoring";
import "~/index.css";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { ASKER, LEA, pendingRequest, serveBotTeam } from "../../test/botTeam";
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

const POSTERS = {
  felix: "Which size should the poster be?",
  nour: "Write the headline",
  marin: "Find a printer",
};

type Team = ReturnType<typeof serveBotTeam>;

/** Léa and her team, in a thread nobody read yet: at its end, with its panel open. */
function newTeam(options?: Parameters<typeof serveBotTeam>[0]): Team {
  // The app keeps where a thread was left from one test to the next.
  rememberTimelinePosition(
    scopedThreadKey({ environmentId: ENVIRONMENT_ID, threadId: ASKER }),
    { rowId: "", offsetWithinRow: 0, scrollOffset: 0, atEnd: true },
    true,
  );
  expandBotWait({ environmentId: ENVIRONMENT_ID, threadId: ASKER });
  return serveBotTeam(options);
}

/** Opens Léa's thread in the whole app; `team` sends what the server would. */
async function openApp(team: Team) {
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
  await expect.element(page.getByText("poster: question 0")).toBeInTheDocument();
  return {
    path: () => router.state.location.pathname,
    [Symbol.asyncDispose]: () => cleanup.disposeAsync(),
  };
}

const panel = () => page.getByRole("region", { name: "Waiting for bots" });
const header = () => panel().getByRole("button").first();
const line = () => document.querySelector("[data-timeline-row-kind=bot-requests]");
const lineText = () => line()?.textContent ?? "";

it("follows the replies as they come, then leaves one line that opens to them", async () => {
  const team = newTeam();
  await using app = await openApp(team);
  team.ask(POSTERS);
  team.say("said", "I asked the team.");
  await expect.element(header().getByText("I'm waiting for Félix, Nour, and Marin")).toBeVisible();
  await expect.poll(lineText).toBe("I asked Félix, Nour, and Marin");
  await expect.element(panel().getByText("Find a printer", { exact: true })).toBeVisible();

  team.reply("nour", "**Come and dance.** It fits on one line, and here is why.");
  await expect.element(header().getByText("I'm still waiting for Félix and Marin")).toBeVisible();
  await expect.element(header().getByText("1 of 3 replies")).toBeVisible();
  await expect.element(panel().getByText("Come and dance.", { exact: true })).toBeVisible();
  // The reply is not a message of its own.
  expect(document.querySelector("[data-message-id^='bot-mail:']")).toBeNull();

  await panel().getByRole("button", { name: /^Nour/ }).click();
  await expect.element(panel().getByText("Written by Nour, not by you")).toBeVisible();
  await expect
    .element(panel().getByText("It fits on one line, and here is why.", { exact: false }))
    .toBeVisible();

  team.reply("felix", "A3.");
  team.reply("marin", "The shop on the square.");
  await expect.element(panel()).not.toBeInTheDocument();
  await expect.poll(lineText).toBe("Félix, Nour, and Marin replied");
  await expect
    .element(page.getByRole("status").getByText("No more replies to wait for"))
    .toBeInTheDocument();

  await page.getByRole("button", { name: "Félix, Nour, and Marin replied" }).click();
  await page.getByRole("button", { name: /^Marin replies: The shop on the square/ }).click();
  await expect.element(page.getByText("Written by Marin, not by you")).toBeInTheDocument();
  await page.getByRole("button", { name: "Open Marin's task" }).click();
  await vi.waitFor(() => expect(app.path()).toBe(`/${ENVIRONMENT_ID}/task-marin`));
});

it("moves nothing in the conversation when a reply comes, and never covers its end", async () => {
  const team = newTeam({ history: 12 });
  await using _app = await openApp(team);
  team.ask(POSTERS);
  team.say("said", "I asked the team.");
  await expect.element(panel()).toBeVisible();
  const last = page.getByText("I asked the team.");
  await expect
    .poll(
      () =>
        last.element().getBoundingClientRect().bottom <=
        panel().element().getBoundingClientRect().top,
    )
    .toBe(true);

  // Someone reads an answer further up.
  const read = page.getByText("Answer 8 for poster.").element();
  read.scrollIntoView({ block: "center" });
  await userEvent.wheel(read, { delta: { y: -40 } });
  const top = () => Math.round(read.getBoundingClientRect().top);
  let before = Number.NaN;
  await expect
    .poll(() => {
      const still = top() === before;
      before = top();
      return still;
    })
    .toBe(true);
  const lineHeight = line()?.getBoundingClientRect().height;
  team.reply("nour", "Come and dance.");
  await expect.element(header().getByText("1 of 3 replies")).toBeVisible();
  expect(top()).toBe(before);
  if (lineHeight !== undefined && line() !== null) {
    expect(line()?.getBoundingClientRect().height).toBe(lineHeight);
  }
  team.reply("felix", "A3.");
  team.reply("marin", "The shop.");
  await expect.element(panel()).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("status").getByText("No more replies to wait for"))
    .toBeInTheDocument();
  expect(top()).toBe(before);
});

it("stays collapsed once the person collapsed it, until a bot needs them", async () => {
  const team = newTeam();
  team.ask(POSTERS);
  {
    await using _app = await openApp(team);
    await header().click();
    await expect.element(header()).toHaveAttribute("aria-expanded", "false");
    await expect.element(header().getByText("3 replies expected")).toBeVisible();
    team.reply("nour", "Come and dance.");
    await expect.element(header().getByText("1 of 3 replies")).toBeVisible();
    await expect.element(header()).toHaveAttribute("aria-expanded", "false");
  }
  // The same after a reload.
  await using _app = await openApp(team);
  await expect.element(header()).toHaveAttribute("aria-expanded", "false");
  team.change("marin", { pendingRuntimeRequest: pendingRequest("command", "r1") });
  await expect.element(header().getByText("Marin needs you")).toBeVisible();
  await expect.element(header()).toHaveAttribute("aria-expanded", "true");
  await expect.element(panel().getByText("Waits for your approval")).toBeVisible();
  // Collapsed again, it stays so for that same request.
  await header().click();
  team.reply("felix", "A3.");
  await expect.element(header().getByText("2 of 3 replies")).toBeVisible();
  await expect.element(header()).toHaveAttribute("aria-expanded", "false");
});

it("holds on one line while the thread asks the person something, then opens again", async () => {
  const team = newTeam();
  team.ask(POSTERS);
  await using _app = await openApp(team);
  await expect.element(header()).toHaveAttribute("aria-expanded", "true");
  team.askPerson("Which date?");
  await expect.element(page.getByText("Which date?").first()).toBeVisible();
  await expect.element(header()).toHaveAttribute("aria-expanded", "false");
  // The question is in the conversation, over the panel.
  const question = page.getByRole("region", { name: "Léa asks: Which date?" });
  await expect.element(question).toBeInViewport();
  await expect
    .poll(
      () =>
        panel().element().getBoundingClientRect().top -
        question.element().getBoundingClientRect().bottom,
    )
    .toBeGreaterThan(0);
  // It can still be read meanwhile.
  await header().click();
  await expect.element(panel().getByText("Find a printer")).toBeVisible();
  team.askPerson(null);
  await expect.element(header()).toHaveAttribute("aria-expanded", "true");
});

it("goes above the approval a child thread asks for, on one line", async () => {
  const team = newTeam();
  team.ask(POSTERS);
  await using _app = await openApp(team);
  await expect.element(header()).toHaveAttribute("aria-expanded", "true");
  team.sideChatAsks();
  const approval = page.getByRole("region", {
    name: "“Printer search” wants to run a command",
  });
  await expect.element(approval).toBeVisible();
  await expect.element(header()).toHaveAttribute("aria-expanded", "false");
  expect(panel().element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
    approval.element().getBoundingClientRect().top,
  );
});

it("waits for nobody who can no longer reply", async () => {
  const team = newTeam();
  team.ask(POSTERS);
  await using _app = await openApp(team);
  await expect.element(header().getByText("I'm waiting for Félix, Nour, and Marin")).toBeVisible();
  team.archive("felix");
  await expect.element(panel().getByText("This task was closed before a reply")).toBeVisible();
  team.reply("nour", "", true);
  await expect.element(panel().getByText("Stopped before replying")).toBeVisible();
  await expect.element(header().getByText("I'm still waiting for Marin")).toBeVisible();
  // A notice from the server is no reply.
  expect(header().element().textContent).not.toContain("replies");
  team.archive("marin");
  await expect.element(panel()).not.toBeInTheDocument();
  await expect.poll(lineText).toBe("Félix, Nour, and Marin did not reply");
});

it("closes when the bot that asked is removed", async () => {
  const team = newTeam();
  team.ask(POSTERS);
  await using _app = await openApp(team);
  await expect.element(panel()).toBeVisible();
  team.removeBot(LEA.id);
  await expect.element(panel()).not.toBeInTheDocument();
});

it("shows four bots, then one line for the others", async () => {
  const team = newTeam();
  team.ask({ ...POSTERS, hugo: "Pick the colors", ines: "Book the room", tom: "Call the band" });
  await using _app = await openApp(team);
  await expect.element(header().getByText("I'm waiting for 6 bots")).toBeVisible();
  expect(panel().element().querySelectorAll("li")).toHaveLength(4);
  team.reply("felix", "A3.");
  await expect.element(panel().getByText("2 other requests")).toBeVisible();
  await panel().getByRole("button", { name: "2 other requests" }).click();
  await expect.element(panel().getByRole("button", { name: /^Félix/ })).toBeInTheDocument();
  expect(panel().element().querySelectorAll("li")).toHaveLength(6);
});

it("works from the keyboard, and gives the focus back to the message when it closes", async () => {
  const team = newTeam();
  team.ask({ nour: "Write the headline" });
  await using _app = await openApp(team);
  await expect.element(header()).toBeVisible();
  (header().element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(header()).toHaveAttribute("aria-expanded", "false");
  await userEvent.keyboard(" ");
  await expect.element(header()).toHaveAttribute("aria-expanded", "true");
  team.reply("nour", "Come and dance.");
  await expect.element(panel()).not.toBeInTheDocument();
  await expect
    .poll(() => document.activeElement?.getAttribute("data-testid"))
    .toBe("composer-editor");
});
