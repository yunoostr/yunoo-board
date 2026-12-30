import { createMemoryHistory } from "@tanstack/react-router";
import { type ClientSettings, DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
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

const setDesign = (settings: Partial<ClientSettings>) =>
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    ...settings,
  });

it("keeps the message being written when the composer changes layout", async () => {
  await page.viewport(1280, 800);
  setDesign({ newDesignEnabled: false });
  const cleanup = new AsyncDisposableStack();
  await using _cleanup = cleanup;
  cleanup.use(installFakeEnvironment(serveBotTeam().threads(), { acceptCommands: true }));
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${ASKER}`] }),
  );
  await router.load();
  cleanup.use(await render(<AppRoot router={router} />, { router: false }));

  const editor = page.getByTestId("composer-editor");
  const add = page.getByRole("button", { name: "Add to the message" });
  await editor.click();
  await userEvent.keyboard("Glaze ten bowls");
  await expect.element(add).not.toBeInTheDocument();

  setDesign({ newDesignEnabled: true });
  await expect.element(add).toBeVisible();
  await expect.element(editor).toHaveTextContent("Glaze ten bowls");

  // What the menu inserts goes where the caret was, and the caret stays after it.
  await add.click();
  await page.getByRole("menuitem", { name: "Bot, file or thread" }).click();
  await expect.element(editor).toHaveTextContent("Glaze ten bowls @");
  await expect.element(editor).toHaveFocus();
  await userEvent.keyboard("{Backspace}today");

  // A narrow window has the phone's composer.
  await page.viewport(600, 800);
  await expect.element(add).not.toBeInTheDocument();
  await expect.element(editor).toHaveTextContent("Glaze ten bowls today");
  await page.viewport(1280, 800);
  await expect.element(add).toBeVisible();
  await expect.element(editor).toHaveTextContent("Glaze ten bowls today");
});
