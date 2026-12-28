import {
  EnvironmentId,
  WorkflowRequestError,
  type WorkflowFilesReview,
  type WorkflowReviewedFile,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { WorkflowFilesControl } from "../settings/WorkflowFilesControl";
import { WorkflowFilesConsent } from "./WorkflowFilesConsent";

const environmentId = EnvironmentId.make("workshop");
const file = (name: string, source: string | null = `// ${name}`): WorkflowReviewedFile => ({
  name,
  source,
  isCut: false,
  linksTo: null,
});
const reviewOf = (over: Partial<WorkflowFilesReview> = {}): WorkflowFilesReview => ({
  isAllowed: false,
  offBy: null,
  directory: "/home/user/.yunoo/workflows",
  directoryLinksTo: null,
  single: false,
  files: [file("release.ts")],
  unfinishedRuns: 0,
  digest: "first",
  ...over,
});

const state = vi.hoisted(() => ({
  review: null as unknown,
  calls: [] as Array<unknown>,
  answer: null as unknown,
  canUseTerminal: true,
  cannotRead: false,
}));
/** What the server says, and what it answers to a click. */
const given = (over: { review?: WorkflowFilesReview; answer?: unknown } = {}) =>
  Object.assign(
    state,
    { review: reviewOf(), answer: null, calls: [], canUseTerminal: true, cannotRead: false },
    over,
  );

vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: state.review,
    error: null,
    isPending: false,
    refresh: vi.fn(),
  })) as never,
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => state.canUseTerminal,
  useEnvironmentScopeDenied: () => state.cannotRead,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => (value: { readonly input: unknown }) => {
    state.calls.push(value.input);
    return Promise.resolve(state.answer);
  }) as never,
}));

const show = () =>
  render(<WorkflowFilesConsent environmentId={environmentId} label="Workshop" />, {
    router: "/workflows",
  });
const allowButton = page.getByRole("button", { name: "Allow these files" });

it("shows the exact files, where they are and what allowing them starts, then allows those", async () => {
  given();
  state.review = reviewOf({
    directoryLinksTo: "/data/workflows",
    files: [
      file("release.ts", "await deploy();\u202E"),
      { ...file("long.ts"), isCut: true },
      { ...file("shared.ts"), linksTo: "/tmp/shared.ts" },
      file("locked.ts", null),
    ],
    unfinishedRuns: 2,
  });
  state.answer = AsyncResult.success(reviewOf({ isAllowed: true }));
  await using screen = await show();

  await expect.element(page.getByText("Let workflow files run on Workshop?")).toBeVisible();
  await expect.element(page.getByText("await deploy();⟨U+202E⟩")).toBeVisible();
  for (const text of [
    "/home/user/.yunoo/workflows",
    "/data/workflows",
    "/tmp/shared.ts",
    /longer than what is shown/,
    /cannot be read now/,
    /2 runs that were not finished go on/,
    /changed later runs too/,
  ]) {
    await expect.element(screen.getByText(text)).toBeVisible();
  }
  expect(state.calls).toEqual([]);
  await allowButton.click();
  expect(state.calls).toEqual([{ digest: "first" }]);
});

it("shows files that changed before the click, and allows only those it shows", async () => {
  given();
  state.answer = AsyncResult.success(
    reviewOf({ digest: "second", files: [file("release.ts", "// other")] }),
  );
  await using _screen = await show();
  await allowButton.click();
  await expect.element(page.getByRole("alert").getByText(/Nothing was allowed/)).toBeVisible();
  await expect.element(page.getByText("// other")).toBeVisible();
  await allowButton.click();
  expect(state.calls).toEqual([{ digest: "first" }, { digest: "second" }]);
});

it("allows nothing it cannot show, or that this connection or the organization forbids", async () => {
  given();
  state.review = reviewOf({ files: [], digest: null });
  await using screen = await show();
  await expect.element(page.getByText("This folder cannot be read")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Allow this folder" })).toBeDisabled();

  state.review = reviewOf();
  state.canUseTerminal = false;
  await screen.rerender(<WorkflowFilesConsent environmentId={environmentId} label="Workshop " />);
  await expect.element(allowButton).toBeDisabled();
  await expect.element(page.getByText(/cannot allow workflow files/)).toBeVisible();

  // A connection that may not even read them is told the same, not a server error.
  state.review = null;
  state.cannotRead = true;
  await screen.rerender(<WorkflowFilesConsent environmentId={environmentId} label="Workshop" />);
  await expect.element(page.getByText(/cannot allow workflow files/)).toBeVisible();
  state.cannotRead = false;

  state.review = reviewOf({ offBy: "Example Corp" });
  await screen.rerender(<WorkflowFilesConsent environmentId={environmentId} label="Workshop" />);
  await expect
    .element(page.getByText("Example Corp keeps workflows off on Workshop."))
    .toBeVisible();
  await expect.element(allowButton).not.toBeInTheDocument();
});

it("keeps the files and says why when the server could not save the choice", async () => {
  given();
  state.answer = AsyncResult.failure(
    Cause.fail(new WorkflowRequestError({ message: "Your choice could not be saved." })),
  );
  await using _screen = await show();
  await allowButton.click();
  await expect.element(page.getByText("Your choice could not be saved.")).toBeVisible();
  await expect.element(page.getByText("// release.ts")).toBeVisible();
  await expect.element(allowButton).toBeEnabled();
});

const environment = (workflowsEnabled: boolean, workflowFilesConsent: boolean) =>
  ({
    environmentId,
    label: "Workshop",
    serverConfig: {
      settings: { workflowsEnabled },
      environment: { capabilities: { workflowFilesConsent } },
    },
  }) as never;

it("says what stopping does before it stops, and never allows from the settings", async () => {
  given();
  state.answer = AsyncResult.success(undefined);
  await using screen = await render(
    <WorkflowFilesControl environment={environment(true, true)} />,
    {
      router: "/settings/labs",
    },
  );
  const stop = page.getByRole("button", { name: "Stop workflows on Workshop" });
  await stop.click();
  const dialog = page.getByRole("alertdialog");
  await expect
    .element(dialog.getByText(/a run that waits for your answer cannot take it/))
    .toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog).not.toBeInTheDocument();
  expect(state.calls).toEqual([]);
  await stop.click();
  await dialog.getByRole("button", { name: "Stop workflows" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(state.calls).toEqual([{}]);

  await screen.rerender(<WorkflowFilesControl environment={environment(false, true)} />);
  await expect
    .element(page.getByRole("link", { name: "Review the workflow files of Workshop" }))
    .toHaveAttribute("href", "/workflows?env=workshop");
});

it("keeps the switch of a server from before the consent", async () => {
  given();
  state.answer = AsyncResult.success(undefined);
  await using _screen = await render(
    <WorkflowFilesControl environment={environment(false, false)} />,
    { router: "/settings/labs" },
  );
  await page.getByRole("switch", { name: "Workflows on Workshop" }).click();
  expect(state.calls).toEqual([{ patch: { workflowsEnabled: true } }]);
});
