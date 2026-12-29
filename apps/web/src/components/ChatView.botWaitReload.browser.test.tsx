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

// The app keeps its mail from one test to the next: only the first to open it sees it load.
it("moves nothing when the mail comes after the conversation, as on a reload", async () => {
  const release = holdMail();
  const team = serveBotTeam({ history: 12 });
  team.ask({ felix: "Which size?", nour: "Write the headline", marin: "Find a printer" });
  team.say("said", "I asked the team.");
  team.reply("nour", "Come and dance.");
  // What the screen knew before the reload.
  const threadRef = { environmentId: ENVIRONMENT_ID, threadId: ASKER };
  rememberBotMail(threadRef, {
    requestIds: new Set(["ask-felix", "ask-nour", "ask-marin"]),
    requestByReply: new Map([["reply-nour", "ask-nour"]]),
  });
  rememberWaits(threadRef, 3);

  await page.viewport(1280, 800);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await using cleanup = new AsyncDisposableStack();
  cleanup.use(installFakeEnvironment(team.threads(), { acceptCommands: true }));
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${ASKER}`] }),
  );
  await router.load();
  cleanup.use(await render(<AppRoot router={router} />, { router: false }));

  const last = page.getByText("I asked the team.");
  const place = () => document.querySelector("[data-bot-wait-place]");
  const top = () => Math.round(last.element().getBoundingClientRect().top);
  await expect.element(last).toBeVisible();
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
  const panel = page.getByRole("region", { name: "Waiting for bots" });
  await expect.element(panel.getByText("1 of 3 replies")).toBeVisible();
  expect(place()).toBeNull();
  expect(document.querySelector("[data-bot-wait-panel]")!.getBoundingClientRect().height).toBe(
    kept,
  );
  expect(document.querySelector(reply)).toBeNull();
  expect(top()).toBe(before);
});
