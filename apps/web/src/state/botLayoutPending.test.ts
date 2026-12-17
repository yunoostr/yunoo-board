import { moveBotInLayout } from "@yunoo/client-runtime/state/bots";
import { type BotLayout, BotGroupId, BotId, EnvironmentId } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { saveBotLayout, shownBotLayout, useBotLayoutPendingStore } from "./botLayoutPending";

const ENV = EnvironmentId.make("vps");
const [a, b, c] = ["arthur", "camille", "lea"].map((id) => BotId.make(id));
const GROUP = BotGroupId.make("dev");
const server: BotLayout = {
  ungrouped: [a!, b!, c!],
  groups: [{ id: GROUP, name: "Dev", botIds: [] }],
};
const pending = () => useBotLayoutPendingStore.getState().pending[ENV];
const shown = (current: BotLayout) => shownBotLayout(current, pending());
const reset = () => useBotLayoutPendingStore.setState({ pending: {} });
const unanswered = () => new Promise<never>(() => {});

it("shows a dropped layout at once and starts the next gesture from it", () => {
  reset();
  const sent: Array<BotLayout> = [];
  const send = (layout: BotLayout) => {
    sent.push(layout);
    return unanswered();
  };
  // First drop: lea into Dev. The server has not answered when the second one comes.
  const first = moveBotInLayout(server, c!, GROUP, 0);
  void saveBotLayout(send, ENV, server, first);
  expect(shown(server)).toEqual(first);
  const second = moveBotInLayout(shown(server), a!, GROUP, 0);
  void saveBotLayout(send, ENV, server, second);
  // The second gesture kept the first one: the server is never sent a layout without it.
  expect(sent[1]?.groups[0]?.botIds).toEqual([a, c]);
  expect(shown(server)).toEqual(second);
});

it("goes back to the server's layout when the drop fails, unless a later drop replaced it", async () => {
  reset();
  const first = moveBotInLayout(server, c!, GROUP, 0);
  await saveBotLayout(() => Promise.resolve(null), ENV, server, first);
  expect(shown(server)).toEqual(server);

  // The first drop fails while a second one is on its way: the second one stays on screen.
  const second = moveBotInLayout(first, a!, GROUP, 0);
  let fail = () => {};
  const failing = saveBotLayout(
    () =>
      new Promise<null>((resolve) => {
        fail = () => resolve(null);
      }),
    ENV,
    server,
    first,
  );
  void saveBotLayout(unanswered, ENV, server, second);
  fail();
  await failing;
  expect(shown(server)).toEqual(second);
});

it("keeps the dropped layout until the server sends its own", async () => {
  reset();
  const next = moveBotInLayout(server, c!, GROUP, 0);
  await saveBotLayout(() => Promise.resolve({ stored: next }), ENV, server, next);
  // Answered, but the server's layout has not changed yet: the drop still shows.
  expect(shown(server)).toEqual(next);
  // Another device changes it later: the server's layout shows.
  const other = moveBotInLayout(server, b!, GROUP, 0);
  expect(shown(other)).toEqual(other);
});
