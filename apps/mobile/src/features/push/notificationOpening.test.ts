import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";

import {
  decodeNotificationTarget,
  firstTimeSeen,
  FOREGROUND_BEHAVIOR,
  notificationDestination,
  type NotificationDestination,
} from "./notificationOpening";

const open = { doneAt: null };
const done = { doneAt: "2026-12-20T10:00:00.000Z" };
const linked = { enabled: true };

const destination = (
  input: Partial<Parameters<typeof notificationDestination>[0]>,
): NotificationDestination =>
  notificationDestination({
    connectionsReady: true,
    environment: linked,
    phase: "connected",
    listLoaded: true,
    waitedTooLong: false,
    item: open,
    ...input,
  });

describe("decodeNotificationTarget", () => {
  it("reads what PushNotifier sends", () => {
    const target = decodeNotificationTarget({
      environmentId: "env-1",
      itemId: "question:1",
      threadId: "thread-1",
    });
    expect(Option.getOrNull(target)).toEqual({
      environmentId: "env-1",
      itemId: "question:1",
      threadId: "thread-1",
    });
  });
  it.each([
    [{}],
    [{ environmentId: "env-1", itemId: "question:1" }],
    [{ environmentId: " ", itemId: "question:1", threadId: "thread-1" }],
    [{ environmentId: 3, itemId: "question:1", threadId: "thread-1" }],
  ])("refuses %j instead of opening a wrong page", (data) => {
    expect(Option.isNone(decodeNotificationTarget(data))).toBe(true);
  });
});

describe("notificationDestination", () => {
  it("waits for the connections before deciding anything", () => {
    expect(destination({ connectionsReady: false })).toBe("wait");
    expect(destination({ connectionsReady: false, environment: null })).toBe("wait");
  });
  it("opens the item that still waits", () => {
    expect(destination({})).toBe("item");
  });
  it("opens the chat of an item already done", () => {
    expect(destination({ item: done })).toBe("thread");
  });
  it("opens the chat of an item its machine no longer lists", () => {
    expect(destination({ item: null })).toBe("thread");
  });
  it("opens the Inbox when the environment is no longer linked or is switched off", () => {
    expect(destination({ environment: null, item: null })).toBe("inbox");
    expect(destination({ environment: { enabled: false }, item: null, phase: null })).toBe("inbox");
  });
  it.each(["connecting", "available"] as const)(
    "waits for a machine still being reached (%s)",
    (phase) => {
      expect(destination({ phase, item: null, listLoaded: false })).toBe("wait");
    },
  );
  it.each(["offline", "error", "unsupported", "reconnecting"] as const)(
    "shows the item's page, not a guess, when the machine is away (%s)",
    (phase) => {
      expect(destination({ phase, item: null, listLoaded: false })).toBe("item");
      expect(destination({ phase, item: null, listLoaded: true })).toBe("item");
    },
  );
  it("opens the item from the last list of a machine that dropped", () => {
    expect(destination({ phase: "reconnecting" })).toBe("item");
  });
  it("waits for the list of a connected machine", () => {
    expect(destination({ item: null, listLoaded: false })).toBe("wait");
  });
  it("opens the item's page, which shows loading or the failure, once the list took too long", () => {
    expect(destination({ item: null, listLoaded: false, waitedTooLong: true })).toBe("item");
  });
  it("does not let a slow list overrule what is known", () => {
    expect(destination({ item: done, waitedTooLong: true })).toBe("thread");
    expect(destination({ item: null, listLoaded: true, waitedTooLong: true })).toBe("thread");
    expect(destination({ environment: null, item: null, waitedTooLong: true })).toBe("inbox");
    expect(destination({ connectionsReady: false, waitedTooLong: true })).toBe("wait");
  });
});

describe("firstTimeSeen", () => {
  it("lets a notification open once, whatever the number of times it is handed over", () => {
    const first = firstTimeSeen();
    expect(first("a")).toBe(true);
    expect(first("a")).toBe(false);
    expect(first("b")).toBe(true);
    expect(first("a")).toBe(false);
  });
});

describe("FOREGROUND_BEHAVIOR", () => {
  it("shows no banner, list entry or sound with the app open, nor changes the badge", () => {
    expect(FOREGROUND_BEHAVIOR).toEqual({
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
      shouldSetBadge: false,
    });
  });
});
