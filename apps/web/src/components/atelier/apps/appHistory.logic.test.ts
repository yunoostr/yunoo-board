import { type AppHistoryCall, BotId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { byDay, callAct, daysAgo, historySearch, joinHistory } from "./appHistory.logic";

const call = (id: string, more: Partial<AppHistoryCall> = {}): AppHistoryCall => ({
  id,
  at: "2026-12-29T12:00:00.000Z",
  bot: { id: BotId.make("hugo"), name: "Hugo" },
  app: "gmail",
  accountId: "ca_1",
  tool: null,
  label: null,
  result: "ok",
  times: 1,
  ...more,
});
const does = (kind: "read" | "write", name: string, app = "gmail") =>
  callAct({ app, tool: { name, title: name, kind }, label: null });

describe("callAct", () => {
  it("says what the label holds before what the action's name tells", () => {
    const tool = { name: "SLACK_CHAT_POST_MESSAGE", title: "Post", kind: "write" as const };
    expect(callAct({ app: "slack", tool, label: { kind: "channel", text: "#front" } })).toBe(
      "channel",
    );
    expect(callAct({ app: "slack", tool, label: null })).toBe("send");
    expect(callAct({ app: "slack", tool, label: { kind: "newer", text: "x" } })).toBe("send");
  });

  it("reads what an action does in its name, and names the action when it cannot", () => {
    expect(does("read", "GMAIL_FETCH_EMAILS")).toBe("messages");
    expect(does("read", "GMAIL_LIST_LABELS")).toBe("tool");
    expect(does("write", "GMAIL_CREATE_EMAIL_DRAFT")).toBe("draft");
    expect(does("write", "GMAIL_SEND_DRAFT")).toBe("send");
    expect(does("write", "HUBSPOT_UPDATE_DEAL", "hubspot")).toBe("change");
    expect(does("write", "FACEBOOK_DELETE_POST", "facebook")).toBe("delete");
    expect(does("write", "GMAIL_RUN")).toBe("tool");
    expect(callAct({ app: null, tool: null, label: null })).toBe("unknown");
  });
});

describe("joinHistory", () => {
  const next = { at: "2026-12-01T00:00:00.000Z", id: "a" };
  const older = {
    calls: [
      call("c", { at: "2026-12-29T10:00:00.000Z", result: "pending" }),
      call("b", { at: "2026-12-29T09:00:00.000Z" }),
      call("a", { at: "2026-12-01T00:00:00.000Z" }),
    ],
    next,
  };

  it("puts the new lines on top, and takes the latest state of a line it already had", () => {
    const joined = joinHistory(
      {
        calls: [
          call("d", { at: "2026-12-29T11:00:00.000Z" }),
          call("c", { at: "2026-12-29T10:00:00.000Z" }),
        ],
        next: { at: "2026-12-29T10:00:00.000Z", id: "c" },
      },
      older,
    );
    expect(joined.calls.map(({ id, result }) => [id, result])).toEqual([
      ["d", "ok"],
      ["c", "ok"],
      ["b", "ok"],
      ["a", "ok"],
    ]);
    expect(joined.next).toEqual(next);
  });

  it("forgets the older lines once the history was erased", () => {
    expect(joinHistory({ calls: [] }, older)).toEqual({ calls: [] });
    const fresh = { calls: [call("z", { at: "2026-12-29T13:00:00.000Z" })] };
    expect(joinHistory(fresh, older)).toBe(fresh);
  });
});

it("groups lines by the day they were made on, here", () => {
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
  const days = byDay([
    call("c", { at: at(29, 0) }),
    call("b", { at: at(28, 23) }),
    call("a", { at: at(28, 1) }),
  ]);
  expect(days.map((day) => day.calls.map(({ id }) => id))).toEqual([["c"], ["b", "a"]]);
  const now = new Date(2026, 11, 29, 23, 59).getTime();
  expect(days.map((day) => daysAgo(day.start, now))).toEqual([0, 1]);
});

describe("historySearch", () => {
  it("keeps the filters of the address, and leaves out a bot that cannot exist", () => {
    expect(historySearch({ env: "here", bot: "hugo", app: "gmail" })).toEqual({
      env: "here",
      bot: "hugo",
      app: "gmail",
    });
    expect(historySearch({ bot: "Not a bot!", app: "", env: 3 })).toEqual({});
  });
});
