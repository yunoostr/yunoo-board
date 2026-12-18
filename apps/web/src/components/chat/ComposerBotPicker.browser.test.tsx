import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/models";
import { type Bot, BotId, EnvironmentId, ThreadId } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const environmentId = EnvironmentId.make("environment");
const threadId = ThreadId.make("thread");
const makeBot = (id: string, name: string) =>
  ({
    id: BotId.make(id),
    name,
    role: "",
    picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
    projects: [],
    model: null,
    effort: null,
    permissions: "full-access",
    skills: [],
    mergesAlone: false,
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  }) satisfies Bot;
const arthur = makeBot("arthur", "Arthur");
const hugo = makeBot("hugo", "Hugo");

const state = vi.hoisted(() => ({
  running: false,
  queued: 0,
  canOperate: true,
  serverVersion: "0.4.2",
  succeeds: true,
  sent: [] as Array<{ readonly threadId: string; readonly botId: string | null }>,
}));

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useBotsOf: () => ({ environmentId, bots: [arthur, hugo], loaded: true }),
}));
vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useThreadShell: () =>
    ({
      source: {
        botId: arthur.id,
        lineage: { parentThreadId: null, relationshipToParent: null },
      },
      runtime: state.running ? { status: "running" } : null,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
    }) as EnvironmentThreadShell,
  useServerConfigs: (() =>
    new Map([[environmentId, { environment: { serverVersion: state.serverVersion } }]])) as never,
}));
vi.mock(import("~/state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: () => state.canOperate,
}));
vi.mock(import("~/state/threads"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    environmentThreadDetails: {
      ...original.environmentThreadDetails,
      queuedCountAtom: () => Atom.make(state.queued),
    },
  };
});
vi.mock(import("~/state/use-orchestration-command"), () => ({
  useOrchestrationCommand: (() =>
    async (value: {
      readonly input: { readonly threadId: string; readonly botId: string | null };
    }) => {
      state.sent.push(value.input);
      return state.succeeds
        ? AsyncResult.success({ sequence: 1 })
        : AsyncResult.failure(Cause.fail(new Error("Unknown command")));
    }) as never,
}));
vi.mock(import("~/branding"), async (importOriginal) => ({
  ...(await importOriginal()),
  APP_VERSION: "0.4.2",
}));

import { scopeThreadRef } from "@yunoo/client-runtime/environment";

import { render } from "../../../test/render";
import { ToastProvider } from "../ui/toast";
import { ComposerBotPicker, useComposerBot } from "./ComposerBotPicker";

function Picker() {
  const state = useComposerBot({
    environmentId,
    routeKind: "server",
    routeThreadRef: scopeThreadRef(environmentId, threadId),
    draftId: null,
  });
  return <ComposerBotPicker state={state} size="sm" />;
}

const setup = (input: {
  running?: boolean;
  queued?: number;
  canOperate?: boolean;
  serverVersion?: string;
  succeeds?: boolean;
}) => {
  state.running = input.running ?? false;
  state.queued = input.queued ?? 0;
  state.canOperate = input.canOperate ?? true;
  state.serverVersion = input.serverVersion ?? "0.4.2";
  state.succeeds = input.succeeds ?? true;
  state.sent = [];
};

it("gives an idle thread to another bot from the composer", async () => {
  setup({});
  await using screen = await render(<Picker />);
  await screen.getByRole("button", { name: "Bot" }).click();
  await page.getByRole("menuitemradio", { name: "Hugo" }).click();
  expect(state.sent).toEqual([{ threadId, botId: hugo.id }]);
});

it.each([
  ["works", { running: true }],
  ["has a queued message", { queued: 1 }],
])("says why the bot can't change while the thread %s", async (_case, input) => {
  setup(input);
  await using screen = await render(<Picker />);
  await screen.getByRole("button", { name: "Bot" }).click();
  await expect
    .element(page.getByText("You can switch bots once Arthur finishes."))
    .toBeInTheDocument();
  await expect
    .element(page.getByRole("menuitemradio", { name: "Hugo" }))
    .toHaveAttribute("aria-disabled", "true");
  expect(state.sent).toEqual([]);
});

it("shows the bot without a picker to a connection that can't operate the thread", async () => {
  setup({ canOperate: false });
  await using screen = await render(<Picker />);
  await expect.element(screen.getByTestId("composer-bot")).toHaveTextContent("Arthur");
  expect(screen.container.querySelector("[data-testid=composer-bot-picker]")).toBeNull();
});

it("asks to update a server too old to switch bots", async () => {
  setup({ serverVersion: "0.4.1", succeeds: false });
  await using screen = await render(
    <ToastProvider timeout={0}>
      <Picker />
    </ToastProvider>,
  );
  await screen.getByRole("button", { name: "Bot" }).click();
  await page.getByRole("menuitemradio", { name: "No bot" }).click();
  await expect
    .element(
      page.getByText(
        "This environment runs Yunoo 0.4.1. Update it to 0.4.2 to switch a thread's bot.",
      ),
    )
    .toBeInTheDocument();
  expect(state.sent).toEqual([{ threadId, botId: null }]);
});
