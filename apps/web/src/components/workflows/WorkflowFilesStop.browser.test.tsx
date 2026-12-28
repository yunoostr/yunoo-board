import { EnvironmentId } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { WorkflowFilesStop } from "./WorkflowFilesStop";

const environmentId = EnvironmentId.make("workshop");
const state = vi.hoisted(() => ({
  hasConsent: true,
  isLocked: false,
  calls: [] as Array<unknown>,
}));

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: (() => ({
    environmentId,
    label: "Workshop",
    serverConfig: {
      settings: { workflowsEnabled: true },
      environment: { capabilities: { workflowFilesConsent: state.hasConsent } },
      ...(state.isLocked
        ? { managedPolicy: { organization: "Example Corp", lockedSettings: ["workflowsEnabled"] } }
        : {}),
    },
  })) as never,
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => (value: { readonly input: unknown }) => {
    state.calls.push(value.input);
    return Promise.resolve(AsyncResult.success(undefined));
  }) as never,
}));

const stop = page.getByRole("button", { name: "Stop workflows on Workshop" });
const dialog = page.getByRole("alertdialog");
const older = /older Yunoo: update it to allow them again\./;

it("says what stopping does before it stops", async () => {
  Object.assign(state, { hasConsent: true, isLocked: false, calls: [] });
  await using _screen = await render(<WorkflowFilesStop environmentId={environmentId} />);
  await stop.click();
  await expect
    .element(dialog.getByText(/a run that waits for your answer cannot take it/))
    .toBeVisible();
  await expect.element(dialog.getByText(older)).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog).not.toBeInTheDocument();
  expect(state.calls).toEqual([]);
  await stop.click();
  await dialog.getByRole("button", { name: "Stop workflows" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(state.calls).toEqual([{}]);
});

it("turns the setting of an older server off, unless its organization keeps it", async () => {
  Object.assign(state, { hasConsent: false, isLocked: false, calls: [] });
  await using screen = await render(<WorkflowFilesStop environmentId={environmentId} />);
  await stop.click();
  await expect.element(dialog.getByText(older)).toBeVisible();
  await dialog.getByRole("button", { name: "Stop workflows" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(state.calls).toEqual([{ patch: { workflowsEnabled: false } }]);
  state.isLocked = true;
  await screen.rerender(<WorkflowFilesStop key="locked" environmentId={environmentId} />);
  await expect.element(stop).toBeDisabled();
});
