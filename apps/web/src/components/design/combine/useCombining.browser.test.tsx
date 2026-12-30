import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../../test/render";
import { useCombining } from "./useCombining";

it("draws again until nothing is left to combine, and once more for another page", async () => {
  const goes = { one: 0, two: 0 };
  const draw = (name: "one" | "two") => ({ isPending: ++goes[name] < 4, name });
  function Page({ name }: { readonly name: "one" | "two" }) {
    const { drawn, isWorking } = useCombining(name, () => draw(name));
    return <p>{`${drawn.name} ${isWorking ? "working" : "done"}`}</p>;
  }
  const screen = await render(<Page name="one" />);
  await expect.element(page.getByText("one done")).toBeVisible();
  await screen.rerender(<Page name="two" />);
  await expect.element(page.getByText("two done")).toBeVisible();
  expect(goes.two).toBeGreaterThanOrEqual(4);
});
