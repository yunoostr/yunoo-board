import { BotId } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { teamRow } from "./newThreadTeam.logic";

const team = Array.from({ length: 10 }, (_, index) => ({ id: BotId.make(`bot-${index}`) }));
const everywhere = () => true;
const ids = (row: ReturnType<typeof teamRow>) => row.shown.map(({ id }) => id);

it("shows a small team whole", () => {
  expect(teamRow(team.slice(0, 8), null, everywhere)).toEqual({
    shown: team.slice(0, 8),
    hasMore: false,
  });
});

it("keeps the last place for the rest, and the chosen bot in the row", () => {
  const row = teamRow(team, team[9]!.id, everywhere);
  expect(ids(row)).toEqual([...team.slice(0, 6), team[9]!].map(({ id }) => id));
  expect(row.hasMore).toBe(true);
});

it("shows the open space's bots, with the others one press away", () => {
  const isHere = ({ id }: { readonly id: BotId }) => id === "bot-1" || id === "bot-2";
  expect(ids(teamRow(team, null, isHere))).toEqual(["bot-1", "bot-2"]);
  expect(ids(teamRow(team, team[5]!.id, isHere))).toEqual(["bot-1", "bot-2", "bot-5"]);
  expect(teamRow(team.slice(0, 3), null, isHere).hasMore).toBe(true);
});
