import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  designLinkOf,
  goBack,
  isDesignScreen,
  openScreen,
  relinkedDesignProps,
  screenBefore,
  shownScreen,
  startScreen,
  startTrial,
  trialAmong,
} from "./designScreens.ts";

const element = (id: string, type = "frame", props: DesignProps = {}): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: type === "page" ? null : DesignElementId.make("page"),
  order: "a0",
  type,
  version: 1,
  props,
});
const [today, bowl, basket] = [element("today"), element("bowl"), element("basket")];
const SCREENS = [today, bowl, basket];
const to = (screen: string, link: DesignProps = {}) =>
  designLinkOf({ link: { to: screen, ...link } })!;

describe("a link", () => {
  it("has what it leaves out, and what this version does not know, as the plain one", () => {
    expect(to("bowl")).toEqual({
      to: "bowl",
      transition: "none",
      duration: 300,
      direction: "left",
    });
    expect(to("bowl", { transition: "melt", direction: "up" })).toMatchObject({
      transition: "none",
      direction: "up",
    });
    expect(designLinkOf({})).toBeNull();
    expect(designLinkOf({ link: { transition: "fade" } })).toBeNull();
  });

  it("follows a screen that gets another id, and goes with one that has none", () => {
    const props = { name: "Buy", link: { to: "bowl", transition: "fade", later: 1 } };
    expect(relinkedDesignProps(props, (id) => `${id}-2`)).toEqual({
      name: "Buy",
      link: { to: "bowl-2", transition: "fade", later: 1 },
    });
    expect(relinkedDesignProps(props, () => null)).toEqual({ name: "Buy" });
    expect(relinkedDesignProps(props, (id) => id)).toBe(props);
  });
});

it("takes frames and copies as screens, not the frame around the states of a component", () => {
  expect(isDesignScreen(today)).toBe(true);
  expect(isDesignScreen(element("copy", "instance", { component: "today" }))).toBe(true);
  expect(isDesignScreen(element("states", "frame", { role: "variants" }))).toBe(false);
  expect(isDesignScreen(element("title", "text"))).toBe(false);
});

it("starts with the chosen screen, or with the first one when that is gone", () => {
  expect(startScreen(element("page", "page", { start: "bowl" }), SCREENS)).toBe(bowl);
  expect(startScreen(element("page", "page", { start: "gone" }), SCREENS)).toBe(today);
  expect(startScreen(element("page", "page"), SCREENS)).toBe(today);
  expect(startScreen(undefined, [])).toBeUndefined();
});

describe("a trial", () => {
  const atBasket = openScreen(
    openScreen(startTrial("today"), to("bowl", { transition: "slide", direction: "left" })),
    to("basket", { transition: "fade" }),
  );

  it("goes through three screens and back, the other way round", () => {
    expect(shownScreen(atBasket)).toBe("basket");
    expect(atBasket.leaving).toMatchObject({ screen: "bowl", transition: "fade" });
    const atBowl = goBack(atBasket);
    expect(shownScreen(atBowl)).toBe("bowl");
    expect(screenBefore(atBowl)).toBe("today");
    const atToday = goBack(atBowl);
    expect(atToday.leaving).toMatchObject({
      screen: "bowl",
      transition: "slide",
      direction: "right",
    });
    expect(screenBefore(atToday)).toBeNull();
    expect(goBack(atToday)).toBe(atToday);
  });

  it("stays where it is for a link to the screen that is shown", () => {
    expect(openScreen(atBasket, to("basket"))).toBe(atBasket);
  });

  it("goes on without the screens that were deleted meanwhile", () => {
    expect(trialAmong(atBasket, SCREENS, today)).toBe(atBasket);
    const withoutBasket = trialAmong(atBasket, [today, bowl], today)!;
    expect(shownScreen(withoutBasket)).toBe("bowl");
    expect(withoutBasket.leaving).toBeNull();
    const withoutBowl = trialAmong(atBasket, [today, basket], today)!;
    expect(shownScreen(withoutBowl)).toBe("basket");
    expect(screenBefore(withoutBowl)).toBe("today");
    const again = openScreen(openScreen(startTrial("today"), to("bowl")), to("today"));
    expect(trialAmong(again, [today, basket], today)!.path).toHaveLength(1);
    expect(shownScreen(trialAmong(atBasket, [element("new")], element("new"))!)).toBe("new");
    expect(trialAmong(atBasket, [], undefined)).toBeNull();
  });
});
