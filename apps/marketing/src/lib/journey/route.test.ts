import { describe, expect, it } from "vite-plus/test";

import { type Land, changes, narrowRoute, placeAt, poseAt, samples, wideRoute } from "./route";

/** Close to the home page at 1200px and more, where only the evening scene follows the height. */
function wideLand(width: number, height: number): Land {
  const evening = 4837 + (height - 900) * 1.6;
  return {
    width,
    height,
    margin: Math.max(24, (width - 1280) / 2),
    end: evening + 2202 - height,
    heroBottom: 834,
    houseLeft: width / 2 - 20,
    firstCardTop: 915,
    room: { x: width / 2 + 230, y: 779, size: 100 },
    inbox: {
      top: 1427,
      bottom: 2047,
      textBottom: 1550,
      windowTop: 1705,
      bot: { x: width / 2 - 39, y: 1618, size: 330 },
    },
    evening: { top: 3287, bottom: evening, street: height * 0.48, villageGone: 3900 },
    downloadsTop: evening + 132,
    door: { x: width / 2 + 318, y: evening + 2021, size: 123 },
  };
}

/** Close to the home page on a phone of 390px. */
function narrowLand(width: number, height: number): Land {
  return {
    width,
    height,
    margin: 20,
    end: 10_964 - height,
    heroBottom: 1281,
    houseLeft: 0,
    firstCardTop: 1327,
    room: { x: width * 0.63, y: 1228, size: 100 },
    inbox: {
      top: 2472,
      bottom: 3065,
      textBottom: 2583,
      windowTop: 2747,
      bot: { x: width * 0.62, y: 2878, size: 210 },
    },
    evening: { top: 6069, bottom: 7565, street: 20, villageGone: 7173 },
    downloadsTop: 7649,
    door: { x: width * 0.77, y: 10_632, size: 123 },
  };
}

// Two places out of order, and the browser refuses the whole journey.
describe.each([
  ...[640, 720, 900, 1080, 1440, 2000].map((height) => [1440, height, "wide"] as const),
  ...[1200, 1920, 3840].map((width) => [width, 1080, "wide"] as const),
  ...[568, 667, 844, 932].map((height) => [390, height, "narrow"] as const),
  ...[1024, 1366].map((height) => [1024, height, "narrow"] as const),
])("route at %i × %i (%s)", (width, height, kind) => {
  const route =
    kind === "wide" ? wideRoute(wideLand(width, height)) : narrowRoute(narrowLand(width, height));

  it("only goes forward", () => {
    for (const list of [
      route.waypoints.map(({ at }) => at),
      samples(route.waypoints, ["x", "y", "size", "tilt"]),
    ]) {
      expect(list.filter((at, index) => index > 0 && at <= list[index - 1]!)).toEqual([]);
    }
  });

  it("knows every stretch where the umbrella or the letter moves", () => {
    const { waypoints } = route;
    for (const key of ["umbrella", "letter"] as const) {
      const stretches = changes(waypoints, key);
      for (let at = 0; at <= waypoints.at(-1)!.at; at += 10) {
        const moves = poseAt(waypoints, at)[key] !== poseAt(waypoints, at + 1)[key];
        const isCovered = stretches.some((list) => at + 1 > list[0]! && at < list.at(-1)!);
        if (moves) expect(isCovered, `${key} at ${at}`).toBe(true);
      }
    }
  });

  it("starts in the house, ends at the door, and stops at the inbox", () => {
    const visited = new Set<string>();
    for (let at = 0; at <= route.waypoints.at(-1)!.at; at += 10) visited.add(placeAt(route, at));
    visited.add(placeAt(route, route.waypoints.at(-1)!.at));
    expect([...visited]).toEqual(
      kind === "wide"
        ? ["house", "away", "inbox", "door"]
        : ["house", "away", "inbox", "village", "door"],
    );
  });
});
