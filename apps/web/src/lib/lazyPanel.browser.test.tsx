import { Component, type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../test/render";
import { lazyPanel } from "./lazyPanel";

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? (
      <button type="button" onClick={() => this.setState({ failed: false })}>
        Retry
      </button>
    ) : (
      this.props.children
    );
  }
}

const Files = ({ name }: { name: string }) => <p>Files of {name}</p>;

it("fails to its error boundary, then loads again when tried again", async () => {
  using _ = vi.spyOn(console, "error").mockImplementation(() => {});
  const load = vi
    .fn<() => Promise<{ default: typeof Files }>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ default: Files });
  const Panel = lazyPanel(load);
  await using screen = await render(
    <Boundary>
      <Panel name="Pottery" />
    </Boundary>,
  );
  await screen.getByRole("button", { name: "Retry" }).click();
  await expect.element(screen.getByText("Files of Pottery")).toBeVisible();
  expect(load).toHaveBeenCalledTimes(2);
});

it("keeps what finishes loading after the panel closed, and shows it at once the next time", async () => {
  const chunk = Promise.withResolvers<{ default: typeof Files }>();
  const load = vi.fn(() => chunk.promise);
  const Panel = lazyPanel(load);
  await using screen = await render(<Panel name="Pottery" />);
  expect(screen.container.textContent).toBe("");
  await screen.rerender(null);
  await act(async () => chunk.resolve({ default: Files }));
  expect(screen.container.textContent).toBe("");
  await screen.rerender(<Panel name="Garden" />);
  expect(screen.container.textContent).toBe("Files of Garden");
  expect(load).toHaveBeenCalledOnce();
});
