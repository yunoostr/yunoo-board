import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@yunoo/client-runtime/environment";
import { ORCHESTRATION_V2_WS_METHODS, WS_METHODS } from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// Its first transform takes seconds: importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import "~/index.css";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { ASKER, serveBotTeam } from "../../test/botTeam";
import {
  ENVIRONMENT_ID,
  type FakeDriver,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  serveStream,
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

// Read once per page, so every test here has it on.
const NEW_DESIGN = {
  ...DEFAULT_CLIENT_SETTINGS,
  onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  newDesignEnabled: true,
};
// Served once: the app keeps its subscriptions from one test to the next.
serveStream(WS_METHODS.botsLayoutSubscribe, () => [{ ungrouped: ["lea", "felix"], groups: [] }]);

it("keeps the message being written when the composer changes layout", async () => {
  await page.viewport(1280, 800);
  __setClientSettingsForTests(NEW_DESIGN);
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
  await expect.element(editor).toHaveTextContent("Glaze ten bowls");

  // What the menu inserts goes where the caret was, and the caret stays after it.
  await add.click();
  await page.getByRole("menuitem", { name: /^Bot, file or thread/ }).click();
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

it("starts a thread with the bot picked from the faces, however many there are", async () => {
  await page.viewport(1280, 800);
  __setClientSettingsForTests(NEW_DESIGN);
  const launched: Array<{ readonly botId?: string }> = [];
  const cleanup = new AsyncDisposableStack();
  await using _cleanup = cleanup;
  cleanup.use(installFakeEnvironment([]));
  cleanup.use(
    answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input: { readonly botId?: string }) =>
      Effect.suspend(() => {
        launched.push(input);
        return Effect.never;
      }),
    ),
  );
  serveBotTeam({ extraBots: 33 });
  const draftId = DraftId.make("draft-team");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId);
  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  cleanup.use(await render(<AppRoot router={router} />, { router: false }));

  const faces = page.getByRole("group", { name: "Bot", exact: true });
  const editor = page.getByTestId("composer-editor");
  await expect.element(faces.getByRole("button", { name: "Léa" })).toBeVisible();
  expect(faces.getByRole("button").elements()).toHaveLength(7);

  // From face to face with the arrows; picking one leaves the caret in the message field.
  faces.getByRole("button", { name: "Léa" }).element().focus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(faces.getByRole("button", { name: "Félix" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(faces.getByRole("button", { name: "Félix", pressed: true })).toBeVisible();
  await expect.element(editor).toHaveFocus();
  await expect.element(page.getByText("Write to Félix")).toBeVisible();

  // The bots past the row are found by name, and the one picked joins it.
  await page.getByRole("combobox", { name: "All bots" }).click();
  await userEvent.keyboard("Extra 31");
  await page.getByRole("option", { name: "Extra 31" }).click();
  await expect
    .element(faces.getByRole("button", { name: "Extra 31", pressed: true }))
    .toBeVisible();
  expect(faces.getByRole("button").elements()).toHaveLength(7);

  await editor.click();
  await userEvent.keyboard("Glaze ten bowls{Enter}");
  await vi.waitFor(() => expect(launched).toMatchObject([{ botId: "extra-31" }]));
});

/** The colors on the page in a box, from what is really painted. */
async function colorsIn(box: { left: number; top: number; width: number; height: number }) {
  const image = new Image();
  image.src = `data:image/png;base64,${await page.screenshot({ base64: true, save: false })}`;
  await image.decode();
  const canvas = new OffscreenCanvas(box.width, box.height);
  const context = canvas.getContext("2d")!;
  context.drawImage(image, -box.left, -box.top);
  const { data } = context.getImageData(0, 0, box.width, box.height);
  const colors = new Set<string>();
  for (let at = 0; at < data.length; at += 4) colors.add(data.subarray(at, at + 3).join());
  return colors.size;
}

it.each([
  ["light", 1440],
  ["light", 700],
  ["dark", 1440],
  ["dark", 700],
] as const)("shows nothing of the conversation below the field (%s, %i)", async (theme, width) => {
  await page.viewport(width, 800);
  __setClientSettingsForTests(NEW_DESIGN);
  const cleanup = new AsyncDisposableStack();
  await using _cleanup = cleanup;
  const team = serveBotTeam();
  cleanup.use(installFakeEnvironment(team.threads(), { acceptCommands: true }));
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${ASKER}`] }),
  );
  await router.load();
  cleanup.use(await render(<AppRoot router={router} />, { router: false }));
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  // The app's first page sets it; the colors and sizes only exist under it.
  document.documentElement.toggleAttribute("data-new-design", true);
  cleanup.defer(() => document.documentElement.removeAttribute("data-new-design"));
  const { classList } = document.documentElement;
  const wasDark = classList.contains("dark");
  cleanup.defer(() => void classList.toggle("dark", wasDark));
  classList.toggle("dark", theme === "dark");

  team.say("long", "The kiln heats slowly, we watch the color of the bowls. ".repeat(200));
  const timeline = document.querySelector(".messages-timeline-scroll")!;
  await expect.poll(() => timeline.scrollHeight).toBeGreaterThan(1600);
  const card = document.querySelector("[data-composer-card]")!;
  // Lines are 22 px high, so one of these steps puts words in each gap.
  for (const step of [0, 7, 14]) {
    await userEvent.wheel(timeline, { delta: { y: -(step === 0 ? 400 : 7) } });
    await expect.element(page.getByRole("button", { name: "Scroll to end" })).toBeVisible();
    const field = card.getBoundingClientRect();
    const row = card.nextElementSibling!.getBoundingClientRect();
    const left = Math.ceil(field.left);
    const below = { left, top: Math.ceil(row.bottom), width: Math.floor(field.width), height: 18 };
    expect(await colorsIn(below)).toBe(1);
    const corner = { left, top: Math.floor(field.bottom) - 3, width: 3, height: 3 };
    expect(await colorsIn(corner)).toBe(1);
  }
});
