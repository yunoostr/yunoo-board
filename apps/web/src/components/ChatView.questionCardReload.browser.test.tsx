import { createMemoryHistory } from "@tanstack/react-router";
import { RuntimeRequestId } from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import { rememberAskPlace } from "~/botWaitPanelStore";
// Its first transform takes seconds: importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import "~/index.css";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { ASKER, holdInbox, serveBotTeam } from "../../test/botTeam";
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

vi.mock("~/hooks/useNewDesign", () => ({ isNewDesign: () => true, useNewDesign: () => true }));

// The app keeps its inbox once it came: it is held before the first page opens.
const release = holdInbox();

it("keeps the place of a bot's question while the inbox loads, as on a reload", async () => {
  const team = serveBotTeam({ history: 12 });
  team.ask({ nour: "Write the headline" });
  team.say("said", "I asked the team.");
  team.botAsks("nour", "reload", [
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
  await page.viewport(1440, 900);
  const height = 180;
  rememberAskPlace(
    { environmentId: ENVIRONMENT_ID, threadId: ASKER },
    {
      requestId: RuntimeRequestId.make("reload"),
      createdAt: "2099-01-01T00:00:00.000Z",
      height,
    },
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    newDesignEnabled: true,
  });
  using _environment = installFakeEnvironment(team.threads(), {
    acceptCommands: true,
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${ASKER}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const top = () =>
    Math.round(page.getByText("I asked the team.").element().getBoundingClientRect().top);
  const place = () => document.querySelector("[data-question-place]");
  await expect.poll(place).not.toBeNull();
  let before = Number.NaN;
  await expect
    .poll(() => {
      const still = top() === before;
      before = top();
      return still;
    })
    .toBe(true);
  const waitPanel = () =>
    document.querySelector("[data-bot-wait-panel]")?.getBoundingClientRect().height;
  const panelBefore = waitPanel();

  release();
  const card = page.getByRole("region", {
    name: "Nour asks: Should the paper count in the price?",
  });
  await expect.element(card).toBeVisible();
  expect(place()).toBeNull();
  expect(waitPanel()).toBe(panelBefore);
  // The conversation moves only by what the card takes more, or less, than it did then.
  const grown = card.element().getBoundingClientRect().height - height;
  await expect.poll(() => Math.abs(top() + grown - before)).toBeLessThanOrEqual(1);
});
