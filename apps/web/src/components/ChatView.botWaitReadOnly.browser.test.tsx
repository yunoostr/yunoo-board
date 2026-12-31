import { createMemoryHistory } from "@tanstack/react-router";
import { AuthOrchestrationReadScope } from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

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

// The socket is the only fake layer. A device asks once what it may do: this one has its own file.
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

it("shows questions and silences to a device that may only read, without the actions", async () => {
  const team = serveBotTeam();
  team.ask({ felix: "Which size?", nour: "Write the headline", marin: "Find a printer" });
  team.say("said", "I asked the team.");
  // On a computer, the question is in the conversation.
  await page.viewport(390, 844);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  using _environment = installFakeEnvironment(team.threads(), {
    acceptCommands: true,
    scopes: [AuthOrchestrationReadScope],
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${ASKER}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText("I asked the team.")).toBeVisible();
  team.botAsks("marin", "r1", [
    {
      id: "q1",
      header: "Question",
      question: "Should the paper count in the price?",
      options: [
        { label: "Yes", description: "Yes" },
        { label: "No", description: "No" },
      ],
    },
  ]);
  team.silent("felix", 12);
  const panel = page.getByRole("region", { name: "Waiting for bots" });
  await expect.element(panel.getByText("Should the paper count in the price?")).toBeVisible();
  await expect.element(panel.getByText(/^No news for 1[12] min$/)).toBeVisible();
  const buttons = [...panel.element().querySelectorAll("li button")]
    .map((entry) => entry.textContent)
    .filter((text) => text !== "");
  expect(buttons).toEqual(["Open Marin's task"]);
});
