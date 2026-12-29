import { type Bot, BotId, type McpServerAccess } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { accessDraft, accessOf, serverHolders } from "./serverAccess.logic";

const bot = (id: string, createdAt: string, notice?: string) =>
  ({
    id: BotId.make(id),
    name: id,
    createdAt,
    ...(notice === undefined ? {} : { settingsNotice: notice }),
  }) as unknown as Bot;
const access = (...bots: ReadonlyArray<readonly [string, string]>): McpServerAccess => ({
  bots: bots.map(([id, since]) => ({ id: BotId.make(id), since })),
  withoutBot: false,
});
const ids = (bots: ReadonlyArray<{ readonly id: BotId }>) => bots.map(({ id }) => id);

describe("who gets a server", () => {
  it("is everyone before the owner chooses, and starts a choice from all of them", () => {
    const bots = [bot("lea", "2026-01-01"), bot("hugo", "2026-02-01")];
    expect(serverHolders(undefined, bots).everyone).toBe(true);
    const draft = accessDraft(undefined, bots);
    expect(accessOf(draft)).toBeNull();
    expect(accessOf({ ...draft, everyone: false })).toEqual({
      bots: [
        { id: "lea", since: "2026-01-01" },
        { id: "hugo", since: "2026-02-01" },
      ],
      withoutBot: true,
    });
  });

  it("leaves out a bot made again under the same name", () => {
    const bots = [bot("lea", "2026-03-01")];
    const choice = access(["lea", "2026-01-01"]);
    expect(serverHolders(choice, bots)).toMatchObject({ bots: [], unknown: [] });
    expect(accessDraft(choice, bots).chosen).toEqual([]);
  });

  it("keeps one that is gone or can't be read, until the owner takes it away", () => {
    // Unreadable, its creation date is its folder's.
    const bots = [bot("lea", "2026-09-09", "unreadable")];
    const choice = access(["lea", "2026-01-01"], ["hugo", "2026-02-01"]);
    expect(ids(serverHolders(choice, bots).unknown)).toEqual(["lea", "hugo"]);
    expect(accessOf(accessDraft(choice, bots))).toEqual(choice);
  });
});
