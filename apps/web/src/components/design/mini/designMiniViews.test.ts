import { scopedThreadKey, scopeThreadRef } from "@yunoo/client-runtime/environment";
import {
  BotId,
  type DesignBotAtWork,
  DesignElementId,
  EnvironmentId,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { browserMiniPlayerSource, usePreviewMiniPlayerStore } from "~/previewMiniPlayerStore";
import { useRightPanelStore } from "~/rightPanelStore";

import { floatPanelSurfaceOnClose } from "../../preview/agentOpenedPreviews";
import {
  applyDesignBots,
  closeDesignMiniView,
  followedHand,
  isDesignWorkBeside,
  resetDesignMiniViewsForTests,
} from "./designMiniViews";
import { openFollowedDesign } from "./openDesign";

const app = vi.hoisted(() => ({
  autoShow: true,
  isSheet: false,
  saved: new Map<string, string>(),
}));
vi.mock(import("~/hooks/useSettings"), async (original) => ({
  ...(await original()),
  getClientSettings: (() => ({ browserAutoShowFloatingPreview: app.autoShow })) as never,
}));
vi.mock(import("~/signedOut"), async (original) => ({
  ...(await original()),
  accountStorage: (() => ({
    getItem: (key: string) => app.saved.get(key) ?? null,
    setItem: (key: string, value: string) => app.saved.set(key, value),
    removeItem: (key: string) => app.saved.delete(key),
  })) as never,
}));

const environmentId = EnvironmentId.make("mini");
const chat = scopeThreadRef(environmentId, ThreadId.make("chat"));
const DESIGN = { kind: "design" };
const BROWSER = browserMiniPlayerSource("tab");

let count = 0;
/** What the server tells of a bot that just did something. */
const hand = (
  pageId: string | null,
  {
    thread = "chat",
    run = "run-1",
    opened = null,
    isShown = false,
    ...rest
  }: {
    readonly thread?: string;
    readonly run?: string;
    /** `"now"` when this very gesture brings the view in front. */
    readonly opened?: number | "now" | null;
    readonly isShown?: boolean;
    readonly elementId?: string;
  } = {},
): DesignBotAtWork => {
  count += 1;
  const elementId = DesignElementId.make(rest.elementId ?? pageId ?? "color");
  return {
    botId: BotId.make("colette"),
    threadId: ThreadId.make(thread),
    elementId,
    gesture: "draw",
    count,
    view: {
      threadId: chat.threadId,
      runId: RunId.make(run),
      pageId: pageId === null ? null : DesignElementId.make(pageId),
      opened:
        opened === null ? null : { count: opened === "now" ? count : opened, isShown, elementId },
    },
  };
};
const apply = (bots: ReadonlyArray<DesignBotAtWork>, now = 0) =>
  applyDesignBots(environmentId, bots, now);
const floating = () =>
  usePreviewMiniPlayerStore.getState().byThreadKey[scopedThreadKey(chat)]?.source;
const page = () => followedHand(chat)?.pageId;
const who = () => followedHand(chat)?.threadId;
/** The app is loaded again: only what is saved stays. */
const reload = () => {
  resetDesignMiniViewsForTests();
  usePreviewMiniPlayerStore.setState({ byThreadKey: {} });
};

beforeEach(() => {
  count = 0;
  app.autoShow = true;
  app.isSheet = false;
  app.saved.clear();
  reload();
  useRightPanelStore.setState({ byThreadKey: {} });
  vi.stubGlobal("window", {
    localStorage: undefined,
    matchMedia: () => ({ matches: app.isSheet }),
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
});

describe("coming over the chat", () => {
  it("waits for the first change, and follows the bot from page to page", () => {
    apply([hand("home")]);
    expect(floating()).toBeUndefined();

    apply([hand("home", { opened: "now", elementId: "title" })]);
    expect(floating()).toEqual(DESIGN);
    expect(followedHand(chat)).toMatchObject({ pageId: "home", elementId: "title" });

    apply([hand("cart", { opened: "now" })]);
    expect(page()).toBe("cart");
  });

  it.each([
    { name: "the setting is off", given: () => void (app.autoShow = false) },
    { name: "the panel takes the whole width", given: () => void (app.isSheet = true) },
    {
      name: "Design is already beside",
      given: () => useRightPanelStore.getState().open(chat, "design"),
    },
  ])("does not when $name", ({ given }) => {
    given();
    apply([hand("home", { opened: "now" })]);
    expect(floating()).toBeUndefined();
    expect(page()).toBe("home");
  });

  it("leaves a browser its place, except for a new page or a `show`", () => {
    apply([hand("home", { opened: "now" })]);
    const opened = count;
    usePreviewMiniPlayerStore.getState().open(chat, BROWSER);
    apply([hand("home", { opened })]);
    expect(floating()).toEqual(BROWSER);

    apply([hand("cart", { opened: "now" })]);
    expect(floating()).toEqual(DESIGN);
    usePreviewMiniPlayerStore.getState().open(chat, BROWSER);
    apply([hand("cart", { opened: "now", isShown: true })]);
    expect(floating()).toEqual(DESIGN);
  });
});

describe("closed by the person", () => {
  it("stays closed for this work, also after a reload, and comes back for the next", () => {
    apply([hand("home", { opened: "now" })]);
    closeDesignMiniView(chat);
    expect(floating()).toBeUndefined();
    apply([hand("cart", { opened: "now" })]);
    apply([hand("cart", { opened: "now", isShown: true })]);
    expect(floating()).toBeUndefined();

    reload();
    apply([hand("cart", { opened: "now" })]);
    expect(floating()).toBeUndefined();

    apply([hand("cart", { run: "run-2", opened: "now" })]);
    expect(floating()).toEqual(DESIGN);
  });

  it("comes back when the full Design it became is closed while the bot works", () => {
    const closePanel = () => {
      useRightPanelStore.getState().close(chat);
      floatPanelSurfaceOnClose(
        chat,
        { kind: "design" },
        { autoShowFloatingPreview: true, previewState: null as never, deviceState: null },
      );
    };
    const bot = hand("home", { opened: "now" });
    apply([bot]);
    openFollowedDesign(chat);
    expect(floating()).toBeUndefined();
    closePanel();
    expect(floating()).toEqual(DESIGN);

    openFollowedDesign(chat);
    apply([]);
    closePanel();
    expect(floating()).toBeUndefined();
  });
});

describe("the work is over", () => {
  it("leaves the result in view, and a reload does not open it again", () => {
    apply([hand("home", { opened: "now" })]);
    apply([]);
    expect(floating()).toEqual(DESIGN);
    expect(isDesignWorkBeside(chat)).toBe(false);
    expect(page()).toBe("home");

    reload();
    apply([]);
    expect(floating()).toBeUndefined();
  });
});

describe("several assistants at once", () => {
  const start = () => {
    const one = hand("home", { thread: "one", opened: "now" });
    apply([one]);
    return one;
  };

  it("follows one for as long as it works, then another", () => {
    start();
    const two = hand("cart", { thread: "two", opened: "now" });
    apply([hand("home", { thread: "one" }), two], 100);
    expect(who()).toBe("one");
    apply([hand("home", { thread: "one" }), hand("cart", { thread: "two" })], 200);
    expect(who()).toBe("one");
    // It is done.
    apply([hand("cart", { thread: "two" })], 300);
    expect(who()).toBe("two");
  });

  it("leaves one that does nothing for a while", () => {
    const one = start();
    apply([one, hand("cart", { thread: "two" })], 7_000);
    expect(who()).toBe("one");
    apply([one, hand("cart", { thread: "two" })], 9_000);
    expect(who()).toBe("two");
  });

  it("goes to what another shows on purpose", () => {
    const one = start();
    apply([one, hand("cart", { thread: "two", opened: "now", isShown: true })], 100);
    expect(who()).toBe("two");
  });
});

it("stays on its page when a color is saved, which is on none", () => {
  apply([hand("home", { opened: "now" })]);
  apply([hand(null)]);
  expect(page()).toBe("home");
});
