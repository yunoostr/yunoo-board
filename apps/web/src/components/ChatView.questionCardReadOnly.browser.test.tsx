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
  type FakeThread,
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

vi.mock("~/hooks/useNewDesign", () => ({ isNewDesign: () => true, useNewDesign: () => true }));

async function openReadOnly(threads: ReadonlyArray<FakeThread>, opened: string) {
  await page.viewport(1440, 900);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    newDesignEnabled: true,
  });
  const cleanup = new AsyncDisposableStack();
  cleanup.use(
    installFakeEnvironment(threads, {
      acceptCommands: true,
      capabilities: { botAnswerInPlace: true },
      scopes: [AuthOrchestrationReadScope],
    }),
  );
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${opened}`] }),
  );
  await router.load();
  cleanup.use(await render(<AppRoot router={router} />, { router: false }));
  return cleanup;
}

it("shows a question to a device that may only read, without a way to answer", async () => {
  const team = serveBotTeam();
  team.ask({ nour: "Write the headline" });
  team.say("said", "I asked the team.");
  await using _app = await openReadOnly(team.threads(), ASKER);
  team.botAsks("nour", "read", [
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
  const card = page.getByRole("region", {
    name: "Nour asks: Should the paper count in the price?",
  });
  await expect
    .element(card)
    .toMatchTextContent("This device can read the question, not answer it.");
  await expect.element(card).toMatchTextContent("Yes");
  expect(card.getByRole("button").elements()).toHaveLength(0);
  expect(card.getByRole("textbox").elements()).toHaveLength(0);
});

it("offers it no answer in place of a bot", async () => {
  const team = serveBotTeam();
  team.ask({ felix: "Which size?" }, { inTask: true });
  await using _app = await openReadOnly(team.threads(), "task-felix");
  const card = page.getByRole("region", { name: "Léa asks Félix" });
  await expect
    .element(card)
    .toMatchTextContent("Félix will answer. There is nothing for you to do.");
  expect(card.getByRole("button", { name: "Answer in its place" }).elements()).toHaveLength(0);
});
