import { createMemoryHistory } from "@tanstack/react-router";
import { ThreadId } from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import { expandBotWait } from "~/botWaitPanelStore";
// Its first transform takes seconds: importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { ASKER, serveBotTeam } from "../../test/botTeam";
import {
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
  threadWithHistory,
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

// A page reads the design once, so what only the previous design shows is in this file.
it("a delegated thread names its source by the environment's current name in both places", async () => {
  // The source was renamed after it delegated, and this client is connected to it.
  const delegated = {
    ...threadWithHistory("thread-delegated", 1),
    linkOrigin: { sessionId: "session-source", label: "yunoo · old-name", access: "full-access" },
    delegatedFrom: {
      environmentId: ENVIRONMENT_ID,
      threadId: ThreadId.make("parent"),
      title: "Parent",
    },
  } as const;
  using _environment = installFakeEnvironment([delegated]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    newDesignEnabled: false,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${delegated.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });

  await expect.element(page.getByText("Subagent of")).toBeVisible();
  await expect
    .element(page.getByText(/^From /), { timeout: 5_000 })
    .toHaveTextContent("From Render scenarios");
});

const waitPanel = () => page.getByRole("region", { name: "Waiting for bots" });
const waitHeader = () => waitPanel().getByRole("button").first();

/** Opens a thread that waits for a bot, in the previous design. */
async function openWaitingThread() {
  expandBotWait({ environmentId: ENVIRONMENT_ID, threadId: ASKER });
  const team = serveBotTeam();
  team.ask({ marin: "Find a printer" });
  await page.viewport(1280, 800);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    newDesignEnabled: false,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const cleanup = new AsyncDisposableStack();
  cleanup.use(installFakeEnvironment(team.threads(), { acceptCommands: true }));
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${ASKER}`] }),
  );
  await router.load();
  cleanup.use(await render(<AppRoot router={router} />, { router: false }));
  await expect.element(waitHeader()).toHaveAttribute("aria-expanded", "true");
  return { team, [Symbol.asyncDispose]: () => cleanup.disposeAsync() };
}

it("the panel of awaited bots holds on one line above a question", async () => {
  await using app = await openWaitingThread();
  app.team.askPerson("Which date?");
  await expect.element(page.getByText("Which date?").first()).toBeVisible();
  await expect.element(waitHeader()).toHaveAttribute("aria-expanded", "false");
  const question = document.querySelector("[data-chat-composer-top-drawer]")!;
  expect(waitPanel().element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
    question.getBoundingClientRect().top + 20,
  );
});

it("the panel of awaited bots goes above a child thread's approval", async () => {
  await using app = await openWaitingThread();
  app.team.sideChatAsks();
  const approval = page.getByRole("region", { name: "Approval from Printer search" });
  await expect.element(approval).toBeVisible();
  await expect.element(waitHeader()).toHaveAttribute("aria-expanded", "false");
  expect(waitPanel().element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
    approval.element().getBoundingClientRect().top,
  );
});
