import { EnvironmentId, RuntimeRequestId, ThreadId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../index.css";
import { act, render } from "../../test/render";
import { isCommandPaletteOpen, openCommandPalette } from "../commandPaletteBus";
import type { PendingUserInput } from "../session-logic";
import { ComposerPendingUserInputPanel } from "./chat/ComposerPendingUserInputPanel";
import { CommandPalette } from "./CommandPaletteHost";

const code = vi.hoisted(() => Promise.withResolvers<void>());
vi.mock("./CommandPalette", async (original) => {
  await code.promise;
  return original<typeof import("./CommandPalette")>();
});
vi.mock("../state/server", async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@yunoo/shared/keybindings");
  return {
    ...(await original<typeof import("../state/server")>()),
    primaryServerKeybindingsAtom: Atom.make(
      compileResolvedKeybindingsConfig([{ key: "ctrl+k", command: "commandPalette.toggle" }]),
    ),
  };
});

const question: PendingUserInput = {
  requestId: RuntimeRequestId.make("question"),
  createdAt: "2027-01-01T00:00:00.000Z",
  dismissible: false,
  responseCapability: "live",
  questions: [
    {
      id: "question",
      header: "Rollout",
      question: "How should this ship?",
      options: [
        { label: "Incremental", description: "One module at a time" },
        { label: "At once", description: "Every module" },
      ],
      multiSelect: false,
    },
  ],
};

const pendingWindow = () => document.querySelector("[data-pending-window]");

it("keeps the keys from the page while the palette's code is on its way", async () => {
  const onAnswer = vi.fn(() => true);
  const onPageKey = vi.fn();
  await using screen = await render(
    <CommandPalette>
      <textarea aria-label="Message" />
      <ComposerPendingUserInputPanel
        pendingUserInputs={[question]}
        cwd={undefined}
        threadRef={{ environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") }}
        respondingRequestIds={[]}
        answers={{}}
        questionIndex={0}
        onToggleOption={onAnswer}
        onAdvance={vi.fn()}
        onDismiss={vi.fn()}
      />
    </CommandPalette>,
    { router: "/" },
  );
  using listeners = new DisposableStack();
  document.addEventListener("keydown", onPageKey);
  listeners.defer(() => document.removeEventListener("keydown", onPageKey));
  const message = screen.getByLabelText("Message");
  await expect.element(screen.getByText("Incremental")).toBeVisible();

  // With focus on the page, where a digit answers the question, and in the message.
  await act(() => openCommandPalette());
  expect(isCommandPaletteOpen()).toBe(true);
  await userEvent.keyboard("2");
  await userEvent.keyboard("{Escape}");
  expect(isCommandPaletteOpen()).toBe(false);
  message.element().focus();
  await act(() => openCommandPalette());
  await userEvent.keyboard("2{Enter}");

  // Every way out cancels the request and leaves focus where it was.
  await userEvent.keyboard("{Control>}k{/Control}");
  expect(isCommandPaletteOpen()).toBe(false);
  expect(document.activeElement).toBe(message.element());
  await act(() => openCommandPalette());
  await userEvent.click(pendingWindow()!);
  expect(isCommandPaletteOpen()).toBe(false);
  expect(pendingWindow()).toBeNull();
  expect(document.activeElement).toBe(message.element());

  expect(onAnswer).not.toHaveBeenCalled();
  expect(onPageKey).not.toHaveBeenCalled();
  await expect.element(message).toHaveValue("");

  // What was typed for the palette is in its search field once it shows.
  await act(() => openCommandPalette());
  await userEvent.keyboard("go to fix{Backspace}l");
  await act(() => code.resolve());
  const search = page.getByTestId("command-palette").getByRole("combobox");
  await expect.element(search).toHaveValue("go to fil");
  expect(pendingWindow()).toBeNull();
  await expect.element(message).toHaveValue("");

  // It is not added again on the way back from a search opened from the palette.
  await userEvent.click(page.getByRole("option", { name: "Go to file" }));
  await expect.element(page.getByTestId("project-file-picker")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("go to fil");
});
