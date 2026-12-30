import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@yunoo/contracts";
import { useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";
import { useFocusComposerOnThreadOpen } from "./useFocusComposerOnThreadOpen";

function ThreadProbe(props: { threadId: string; place: object }) {
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  useFocusComposerOnThreadOpen(
    scopeThreadRef(EnvironmentId.make("rename"), ThreadId.make(props.threadId)),
    root,
    true,
    false,
    () => composerRef.current?.focus(),
  );
  return (
    <div ref={setRoot}>
      <div {...props.place}>
        <input aria-label="Thread title" />
      </div>
      <textarea aria-label="Message" ref={composerRef} />
    </div>
  );
}

// regression: double-clicking another thread's row or tab lost its rename field to the composer
it.each([
  ["sidebar", { "data-sidebar-row": "thread:beta" }],
  ["tab", { "data-thread-tabs": "" }],
])("keeps the %s rename input when a double-click opens another thread", async (_, place) => {
  // Focus lands immediately on mount and must not steal a rename input on the next frame either.
  using _frames = fakeTimers();
  await using screen = await render(<ThreadProbe threadId="alpha" place={place} />, {
    // A bare hook probe; nothing here navigates.
    router: false,
  });
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Message" }).element());

  const renameInput = screen.getByRole("textbox", { name: "Thread title" });
  renameInput.element().focus();
  await screen.rerender(<ThreadProbe threadId="beta" place={place} />);
  await act(() => vi.advanceTimersToNextFrame());
  await expect.element(renameInput).toHaveFocus();
});
