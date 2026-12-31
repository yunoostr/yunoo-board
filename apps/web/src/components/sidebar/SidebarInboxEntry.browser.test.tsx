import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({ loaded: true }));
vi.mock(import("~/state/inbox"), async (original) => ({
  ...(await original()),
  useInboxLoaded: () => state.loaded,
}));
const spoken = vi.hoisted(() => ({ messages: [] as string[] }));
vi.mock(import("~/lib/announce"), async (original) => ({
  ...(await original()),
  announce: (message: string) => void spoken.messages.push(message),
}));

import { useInboxEntry } from "./SidebarInboxEntry";

function Entry({ count }: { readonly count: number }) {
  const { label, badge } = useInboxEntry(count);
  return (
    <button type="button" aria-label={label}>
      {badge}
    </button>
  );
}

/** Two entries are mounted, as when a window shows its bar twice. */
const entries = async () => {
  state.loaded = false;
  spoken.messages = [];
  const at = (count: number) => (
    <>
      <Entry count={count} />
      <Entry count={count} />
    </>
  );
  const screen = await render(at(0));
  return Object.assign(screen, {
    setCount: (count: number, loaded = true) => {
      state.loaded = loaded;
      return screen.rerender(at(count));
    },
  });
};

it("says a changed count once, outside the button's name", async () => {
  await using screen = await entries();
  // The first count is not news.
  await screen.setCount(3);
  expect(spoken.messages).toEqual([]);

  await screen.setCount(4);
  expect(spoken.messages).toEqual(["4 waiting for you"]);
  await expect
    .element(screen.getByRole("button", { name: "Inbox, 4 waiting for you" }))
    .toHaveLength(2);

  await screen.setCount(120);
  await expect.element(screen.getByText("99+").first()).toBeVisible();
  await screen.setCount(0);
  await expect.element(screen.getByRole("button", { name: "Inbox", exact: true })).toHaveLength(2);
  expect(spoken.messages).toEqual(["4 waiting for you", "120 waiting for you"]);
});

it("keeps quiet about the count the lists bring in as they load", async () => {
  await using screen = await entries();
  await screen.setCount(3, false);
  await screen.setCount(5);
  expect(spoken.messages).toEqual([]);
  // A machine that connects later brings its own list in quietly too.
  await screen.setCount(5, false);
  await screen.setCount(7);
  expect(spoken.messages).toEqual([]);

  await screen.setCount(8);
  expect(spoken.messages).toEqual(["8 waiting for you"]);
});
