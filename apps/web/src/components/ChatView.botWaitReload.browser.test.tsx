import { createMemoryHistory } from "@tanstack/react-router";
import { BotMessageId, botMailThreadMessageId } from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import { rememberBotMail, rememberWaits } from "~/botWaitPanelStore";
// Its first transform takes seconds: importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import "~/index.css";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { ASKER, holdMail, serveBotTeam } from "../../test/botTeam";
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

const threadRef = { environmentId: ENVIRONMENT_ID, threadId: ASKER };

/** A thread where one of three bots replied, as the screen knew it before the reload. */
function askedTeam() {
  const team = serveBotTeam({ history: 12 });
  team.ask({ felix: "Which size?", nour: "Write the headline", marin: "Find a printer" });
  team.say("said", "I asked the team.");
  team.reply("nour", "Come and dance.");
  rememberBotMail(threadRef, {
    requestIds: new Set(["ask-felix", "ask-nour", "ask-marin"]),
    requestByReply: new Map([["reply-nour", "ask-nour"]]),
    openQuestions: new Set(),
    answersInPlace: new Map(),
    wasAsked: false,
  });
  rememberWaits(threadRef, 3);
  return team;
}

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
  await expect.element(last()).toBeVisible();
  return cleanup;
}

const last = () => page.getByText("I asked the team.");
const stored = () => localStorage.getItem("yunoo:bot-wait-panel:v1");
const place = () => document.querySelector("[data-bot-wait-place]");
const panel = () => page.getByRole("region", { name: "Waiting for bots" });

// The app keeps its mail from one test to the next: these run in order, and the mail comes in the
// second one.
const release = holdMail();

it("still knows the panel's place after a reload the mail never reached", async () => {
  const team = askedTeam();
  await using _app = await openApp(team);
  await expect.poll(place).not.toBeNull();
  await expect.poll(place, { timeout: 10_000 }).toBeNull();
  expect(stored()).toContain('"waits":3');
});

it("moves nothing when the mail comes after the conversation, as on a reload", async () => {
  const team = askedTeam();
  await using _app = await openApp(team);
  const top = () => Math.round(last().element().getBoundingClientRect().top);
  await expect.poll(() => place()?.getBoundingClientRect().height ?? 0).toBeGreaterThan(100);
  const reply = `[data-message-id="${botMailThreadMessageId(BotMessageId.make("reply-nour"))}"]`;
  expect(document.querySelector(reply)).toBeNull();
  let before = Number.NaN;
  await expect
    .poll(() => {
      const still = top() === before;
      before = top();
      return still;
    })
    .toBe(true);
  const kept = place()!.getBoundingClientRect().height;

  release();
  await expect.element(panel().getByText("1 of 3 replies")).toBeVisible();
  expect(place()).toBeNull();
  expect(document.querySelector("[data-bot-wait-panel]")!.getBoundingClientRect().height).toBe(
    kept,
  );
  expect(document.querySelector(reply)).toBeNull();
  expect(top()).toBe(before);
});

it("shows the conversation and the panel when the browser's storage is full", async () => {
  const team = askedTeam();
  await using _app = await openApp(team);
  await expect.element(panel().getByText("1 of 3 replies")).toBeVisible();
  const write = Storage.prototype.setItem;
  using full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    key,
    value,
  ) {
    if (key === "yunoo:bot-wait-panel:v1") throw new DOMException("full", "QuotaExceededError");
    write.call(this, key, value);
  });
  team.reply("felix", "A3.");
  await expect.element(panel().getByText("2 of 3 replies")).toBeVisible();
  expect(full.mock.calls.some(([key]) => key === "yunoo:bot-wait-panel:v1")).toBe(true);
  await expect.element(last()).toBeVisible();
});

it("remembers a thread's 200 latest requests, with the replies to them", () => {
  const ids = Array.from({ length: 250 }, (_, index) => `ask-${index}`);
  rememberBotMail(threadRef, {
    requestIds: new Set(ids),
    requestByReply: new Map(ids.map((id) => [`reply-to-${id}`, id])),
    openQuestions: new Set(),
    answersInPlace: new Map(),
    wasAsked: false,
  });
  expect(stored()).toContain('"requestIds":["ask-50",');
  expect(stored()).toContain('"requestByReply":[["reply-to-ask-50","ask-50"],');
  expect(stored()).toContain('["reply-to-ask-249","ask-249"]]');
});
