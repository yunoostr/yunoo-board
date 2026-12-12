import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { useAutosavedText } from "./useAutosavedText";

function Field(props: {
  readonly value: string;
  readonly save: (text: string) => Promise<boolean>;
}) {
  const field = useAutosavedText(props.value, props.save);
  return (
    <>
      <input
        aria-label="field"
        value={field.text}
        onChange={(event) => field.change(event.target.value)}
        onBlur={() => void field.commit()}
      />
      <button type="button">elsewhere</button>
      {field.failed ? <p>not saved</p> : null}
    </>
  );
}

it("keeps the typed text when saving fails", async () => {
  const save = vi.fn(async () => false);
  await using screen = await render(<Field value="server" save={save} />);
  await screen.getByLabelText("field").fill("typed");
  await screen.getByRole("button").click();
  await expect.element(screen.getByText("not saved")).toBeInTheDocument();
  await expect.element(screen.getByLabelText("field")).toHaveValue("typed");
  expect(save).toHaveBeenCalledWith("typed");
});

it("shows the saved text again once saving succeeds", async () => {
  const save = vi.fn(async () => true);
  await using screen = await render(<Field value="server" save={save} />);
  await screen.getByLabelText("field").fill("typed");
  await screen.getByRole("button").click();
  await expect.element(screen.getByLabelText("field")).toHaveValue("server");
  expect(screen.getByText("not saved").elements()).toHaveLength(0);
});
