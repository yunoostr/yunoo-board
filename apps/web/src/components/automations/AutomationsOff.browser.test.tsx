import { type AutomationsHeld, EnvironmentId } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { AutomationsOff } from "./AutomationsOff";

const mac = EnvironmentId.make("mac");
const state = vi.hoisted(() => ({
  held: null as unknown,
  canWrite: true,
  hasHeld: true,
  isLocked: false,
  sent: [] as Array<unknown>,
  answer: null as unknown,
}));
const seed = (held: AutomationsHeld | null) =>
  Object.assign(state, {
    held,
    canWrite: true,
    hasHeld: true,
    isLocked: false,
    sent: [],
    answer: AsyncResult.success(undefined),
  });
const held: AutomationsHeld = {
  active: [
    { id: "a1" as never, name: "Monday report" },
    { id: "a2" as never, name: "Night watch" },
  ],
  unfinishedRuns: 1,
  pausedRuns: 2,
  waitingStarts: 0,
};

vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: (() => ({
    environmentId: mac,
    label: "Mac",
    serverConfig: {
      settings: { automationsEnabled: false },
      environment: { capabilities: { automationsHeld: state.hasHeld } },
      ...(state.isLocked
        ? {
            managedPolicy: { organization: "Example Corp", lockedSettings: ["automationsEnabled"] },
          }
        : {}),
    },
  })) as never,
}));
vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((request: unknown) => ({
    data: request === null ? null : state.held,
    error: null,
    failure: null,
    isPending: false,
    refresh: vi.fn(),
  })) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => state.canWrite,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => (value: { readonly input: unknown }) => {
    state.sent.push(value.input);
    return Promise.resolve(state.answer);
  }) as never,
}));

it("says what goes on before a person restarts them", async () => {
  seed(held);
  await using screen = await render(<AutomationsOff environmentId={mac} machine="Mac" />);
  await expect.element(screen.getByText("Automations are stopped on Mac")).toBeVisible();
  await expect
    .element(screen.getByText("2 automations are on: Monday report, Night watch."))
    .toBeVisible();
  await expect
    .element(screen.getByText("1 unfinished run goes on where it stopped."))
    .toBeVisible();
  expect(state.sent).toEqual([]);
  await screen.getByRole("button", { name: "Restart" }).click();
  expect(state.sent).toEqual([{ patch: { automationsEnabled: true } }]);
});

it("does not offer to restart before it can say what goes on, and says a failure", async () => {
  seed(null);
  await using screen = await render(<AutomationsOff environmentId={mac} machine={undefined} />);
  await expect.element(screen.getByText("Automations are stopped", { exact: true })).toBeVisible();
  const restart = screen.getByRole("button", { name: "Restart" });
  await expect.element(restart).toBeDisabled();

  // An older machine cannot say it.
  state.hasHeld = false;
  state.answer = AsyncResult.failure(Cause.fail(new Error("The disk is full.")));
  await screen.rerender(<AutomationsOff key="old" environmentId={mac} machine={undefined} />);
  await expect
    .element(screen.getByText("Those that are on start again, and unfinished runs go on."))
    .toBeVisible();
  await restart.click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("The disk is full.");
});

it("offers nothing a limited connection or the organization forbids", async () => {
  seed(held);
  state.canWrite = false;
  await using screen = await render(<AutomationsOff environmentId={mac} machine={undefined} />);
  await expect.element(screen.getByText(/^This connection cannot restart them/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Restart" })).toBeDisabled();
  state.isLocked = true;
  await screen.rerender(<AutomationsOff key="kept" environmentId={mac} machine={undefined} />);
  await expect.element(screen.getByText("Example Corp keeps them off.")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Restart" })).not.toBeInTheDocument();
});
