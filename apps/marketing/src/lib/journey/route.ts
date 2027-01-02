// Where Colette is at each scroll position. Lengths are pixels of the page, and `at` is the scroll
// position where she gets there. Only numbers here: `journey.ts` measures the page and moves her.

/** Centre and side of the square she is drawn in. */
export interface Spot {
  x: number;
  y: number;
  size: number;
}

export interface Pose extends Spot {
  /** In degrees. */
  tilt: number;
  /** From 0, closed, to 1, open. */
  umbrella: number;
  /** From 0, put away, to 1, in her hand. */
  letter: number;
}

export interface Waypoint extends Pose {
  at: number;
}

/** A stretch she walks, in small hops. */
export interface Walk {
  from: number;
  to: number;
  hops: number;
}

/** The places where the page already draws her. */
export type Place = "house" | "inbox" | "village" | "door";

/** While the scroll position is in this range, she is in `place` and not on her way. */
export interface Stay {
  place: Place;
  from: number;
  to: number;
}

export interface Route {
  waypoints: Waypoint[];
  walks: Walk[];
  stays: Stay[];
  /** On a wide screen, she grows behind the inbox window while the page scrolls. */
  growth?: { from: number; to: number; start: Spot };
}

/** What the route goes along, measured on the page. */
export interface Land {
  width: number;
  height: number;
  /** The last scroll position. */
  end: number;
  /** Width of the empty band on each side of the cards. */
  margin: number;
  heroBottom: number;
  houseLeft: number;
  firstCardTop: number;
  room: Spot;
  inbox: { top: number; bottom: number; textBottom: number; windowTop: number; bot: Spot };
  /** `street` is where she walks, from the top of the screen once the village holds still. Past
   *  `villageGone`, the village is above the screen. */
  evening: { top: number; bottom: number; street: number; villageGone: number };
  downloadsTop: number;
  door: Spot;
}

/** The first pixels of scroll do not count as leaving. */
const DOORSTEP = 6;
/** Share of her height between her centre and her feet. */
const FEET = 0.41;
/** Size she is drawn at in the village. */
const VILLAGE_SIZE = 112;
/** The evening scene only holds still after this much of its own height. */
const EVENING_LEAD = 110;
/** On a very tall screen, distances stop growing with it. */
const TALLEST_STEP = 1300;
/** On a very wide screen, she stays near the cards. */
const WIDEST_MARGIN = 360;

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

const waypoint = (at: number, spot: Spot, rest: Partial<Waypoint> = {}): Waypoint => ({
  tilt: 0,
  umbrella: 0,
  letter: 0,
  ...spot,
  ...rest,
  at,
});

/** From 1200px: down one margin, behind the inbox window, across the village, down the other. */
export function wideRoute(land: Land): Route {
  const { width, height, end, room, inbox, evening, door } = land;
  const margin = Math.min(land.margin, WIDEST_MARGIN);
  const size = Math.min(112, (margin - 14) / 1.1);
  const left = land.margin - margin / 2;
  const right = width - left;
  const step = Math.min(height, TALLEST_STEP);
  /** Room to swing from side to side. None on a 1440px screen. */
  const swing = Math.max(0, (margin - size * 1.16 - 10) / 2) * 0.8;

  /** Floats along a margin, between two heights of the screen. */
  const float = (x: number, from: number, to: number, high: number, low: number): Waypoint[] => {
    if (to <= from) return [];
    const legs = Math.max(1, Math.round((to - from) / 260));
    return Array.from({ length: legs + 1 }, (_, leg) => {
      const at = from + ((to - from) * leg) / legs;
      const wave = Math.sin(leg * 1.25);
      return waypoint(
        at,
        {
          x: x + swing * wave,
          y: at + high + ((low - high) * leg) / legs + 12 * wave,
          size: size * (1 + (swing > 8 ? 0.1 * wave : 0)),
        },
        { tilt: 5 * Math.cos(leg * 1.25), umbrella: 1 },
      );
    });
  };

  // To the inbox. On a tall screen the card shows from the start: she takes a little longer than the
  // page asks for, but is there before the window goes out through the top.
  const band = (inbox.textBottom + inbox.windowTop) / 2;
  const settled = Math.max(
    band - 0.86 * height + 0.33 * step,
    Math.min(DOORSTEP + 0.95 * step, inbox.windowTop - 0.38 * height),
  );
  const pace = Math.min(step, (settled - DOORSTEP) / 0.95);
  const behindWindow = settled - 0.11 * pace;
  const walked = settled - 0.17 * pace;
  const landed = settled - 0.33 * pace;
  const small = Math.min(size, inbox.windowTop - inbox.textBottom - 16);
  const start: Spot = { x: inbox.bot.x, y: 0, size: 128 * Math.min(1, width / 1440) };
  start.y = inbox.windowTop - start.size * 0.62;
  const open = { umbrella: 1 };
  const toInbox = [
    waypoint(DOORSTEP, room),
    waypoint(
      0.12 * pace,
      { x: land.houseLeft - 40, y: room.y - 34, size: room.size * 0.86 },
      { tilt: -6, umbrella: 0.9 },
    ),
    waypoint(
      0.44 * pace,
      { x: left + 10, y: land.heroBottom - 20, size },
      { tilt: -5, umbrella: 1 },
    ),
    waypoint(0.55 * pace, { x: left, y: land.heroBottom + 130, size }, open),
    waypoint(landed - 20, { x: left, y: band - 70, size }, open),
    waypoint(landed + 0.05 * pace, { x: left + 14, y: band, size: small }),
    waypoint(walked, { x: start.x - 130, y: band, size: small }),
    waypoint(behindWindow, start),
  ];

  // The village holds still while she crosses it, letter in hand.
  const windowGone = inbox.windowTop + 12;
  const held = evening.top + EVENING_LEAD;
  const released = evening.bottom - height;
  const street = (at: number) => clamp(at, held, released) + evening.street - VILLAGE_SIZE * FEET;
  const arrival = held - 0.16 * step;
  const departure = released - 0.14 * step;
  const from = width * 0.1 + 88;
  const to = width * 0.62;
  // Before the village holds still she comes up with the page.
  const crossing = [arrival, held, departure].map((at) => {
    const x = from + ((to - from) * (at - arrival)) / (departure - arrival);
    return waypoint(at, { x, y: street(at), size: VILLAGE_SIZE }, { letter: 1 });
  });
  const away = departure + 0.1 * step;
  const clear = released + 0.14 * step;

  // To the front door.
  const atDoor = Math.min(end - 0.02 * height, door.y - 0.84 * height);
  const toDoor = [
    waypoint(windowGone, { x: left, y: windowGone - size, size }, open),
    ...float(left, windowGone + 0.32 * step, arrival - 0.36 * step, 0.24 * height, 0.5 * height),
    ...crossing,
    waypoint(away, { x: width * 0.74, y: street(away) - 110, size: 92 }, { tilt: 5, umbrella: 1 }),
    waypoint(clear, { x: right, y: clear + 0.34 * height, size }, { tilt: 4, umbrella: 1 }),
    ...float(right, released + 0.34 * step, atDoor - 0.36 * step, 0.36 * height, 0.5 * height),
    waypoint(
      atDoor - 0.17 * step,
      { x: right - 30, y: door.y - 190, size },
      { tilt: -3, umbrella: 1 },
    ),
    waypoint(
      atDoor - 0.07 * step,
      { x: door.x + 50, y: door.y - 120, size: door.size * 0.85 },
      { tilt: -4, umbrella: 0.9, letter: 0.3 },
    ),
    waypoint(atDoor, door, { letter: 1 }),
  ];

  return {
    waypoints: [...toInbox, ...toDoor],
    walks: [
      { from: landed + 0.05 * pace, to: walked, hops: 5 },
      { from: arrival, to: departure, hops: 24 },
    ],
    stays: [
      { place: "house", from: -Infinity, to: DOORSTEP },
      { place: "inbox", from: behindWindow, to: windowGone },
      { place: "door", from: atDoor, to: Infinity },
    ],
    growth: { from: behindWindow, to: settled, start },
  };
}

/** Below 1200px there is no margin: she uses the gaps between two sections, and goes out sideways. */
export function narrowRoute(land: Land): Route {
  const { width, height, end, room, inbox, evening, door } = land;
  const gap = land.firstCardTop - land.heroBottom;
  const size = Math.min(64, gap - 4);
  const edge = land.firstCardTop - size * FEET;
  const leaving = Math.max(DOORSTEP, room.y - 0.6 * height);
  const onEdge = leaving + 0.14 * height;
  // On a tall screen the inbox shows soon: she must be out of sight before.
  const out = Math.min(
    onEdge + 0.44 * height,
    Math.max(onEdge + 0.2 * height, inbox.top + 100 - height),
  );

  const floating = Math.min(72, (land.downloadsTop - evening.bottom) * 0.56);
  const sky = land.downloadsTop - floating * 0.5 - 8;
  const leaves = sky - 0.2 * height;
  // On a phone the village stays at the top for long, with her in it.
  const enters = clamp(evening.villageGone, sky - 0.86 * height, leaves - 0.3 * height);
  const flying = { umbrella: 1 };

  const atDoor = Math.min(end - 0.02 * height, door.y - 0.8 * height);
  const waypoints = [
    waypoint(leaving, room),
    waypoint(
      leaving + 0.06 * height,
      { x: room.x - 8, y: room.y - 26, size: room.size * 0.9 },
      { tilt: -4 },
    ),
    waypoint(onEdge, { x: room.x - 24, y: edge, size }),
    waypoint(out, { x: -size, y: edge, size }),
    waypoint(enters, { x: -floating, y: sky, size: floating }, flying),
    waypoint((enters + leaves) / 2, { x: width / 2, y: sky, size: floating }, flying),
    waypoint(leaves, { x: width + floating, y: sky, size: floating }, flying),
    waypoint(
      atDoor - 0.26 * height,
      // On a tall screen the door is still below it at that point.
      { x: width + 60, y: Math.min(door.y - 150, atDoor + 0.66 * height), size: 72 },
      { tilt: -5, umbrella: 1 },
    ),
    waypoint(
      atDoor - 0.1 * height,
      { x: Math.min(width - 50, door.x + 30), y: door.y - 110, size: 80 },
      { tilt: -4, umbrella: 1 },
    ),
    waypoint(atDoor, door, { letter: 1 }),
  ];
  const betweenBoth = (inbox.bottom + evening.top - height) / 2;
  return {
    waypoints,
    walks: [{ from: onEdge, to: out, hops: 11 }],
    stays: [
      { place: "house", from: -Infinity, to: leaving },
      { place: "inbox", from: out, to: betweenBoth },
      { place: "village", from: betweenBoth, to: enters },
      { place: "door", from: atDoor, to: Infinity },
    ],
  };
}

export const placeAt = (route: Route, at: number): Place | "away" =>
  route.stays.find(({ from, to }) => at >= from && at <= to)?.place ?? "away";

/** Goes through every waypoint without overshooting any of them (a monotone cubic curve). */
function curve(points: readonly Waypoint[], index: number, key: keyof Pose, at: number): number {
  const [a, b] = [points[index]!, points[index + 1]!];
  const length = b.at - a.at;
  const slope = (i: number) => {
    const [from, to] = [points[i], points[i + 1]];
    return from && to ? (to[key] - from[key]) / (to.at - from.at) : 0;
  };
  const tangent = (i: number) => {
    const [before, after] = [slope(i - 1), slope(i)];
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  };
  const u = (at - a.at) / length;
  return (
    a[key] * (2 * u ** 3 - 3 * u ** 2 + 1) +
    length * tangent(index) * (u ** 3 - 2 * u ** 2 + u) +
    b[key] * (3 * u ** 2 - 2 * u ** 3) +
    length * tangent(index + 1) * (u ** 3 - u ** 2)
  );
}

export function poseAt(points: readonly Waypoint[], at: number): Pose {
  const first = points[0]!;
  const last = points.at(-1)!;
  if (at <= first.at) return first;
  if (at >= last.at) return last;
  const index = points.findIndex((point) => point.at > at) - 1;
  const value = (key: keyof Pose) => curve(points, index, key, at);
  return {
    x: value("x"),
    y: value("y"),
    size: value("size"),
    tilt: value("tilt"),
    umbrella: value("umbrella"),
    letter: value("letter"),
  };
}

/** How far a straight line may stay from the curve, in pixels, degrees or shares. */
const TOLERANCE: Record<keyof Pose, number> = {
  x: 3,
  y: 3,
  size: 2,
  tilt: 1,
  umbrella: 0.05,
  letter: 0.05,
};

/** The fewest scroll positions between which `keys` can change in a straight line. Browsers that
 *  animate on the main thread slow down with their number. */
export function samples(points: readonly Waypoint[], keys: ReadonlyArray<keyof Pose>): number[] {
  const split = (from: number, to: number): number[] => {
    const [start, end] = [poseAt(points, from), poseAt(points, to)];
    let worst = 1;
    let where: number | undefined;
    for (let i = 1; i < 16; i++) {
      const at = from + ((to - from) * i) / 16;
      const pose = poseAt(points, at);
      for (const key of keys) {
        const straight = start[key] + ((end[key] - start[key]) * i) / 16;
        const off = Math.abs(straight - pose[key]) / TOLERANCE[key];
        if (off > worst) [worst, where] = [off, at];
      }
    }
    return where === undefined ? [to] : [...split(from, where), ...split(where, to)];
  };
  // Nothing changes before and after a waypoint like its neighbours: it adds nothing.
  const same = (a: Waypoint, b: Waypoint) => keys.every((key) => a[key] === b[key]);
  const useful = points.filter((point, index) => {
    const [before, after] = [points[index - 1], points[index + 1]];
    return !before || !after || !same(before, point) || !same(point, after);
  });
  const [first, ...others] = useful.map(({ at }) => at);
  return [first!, ...others.flatMap((at, index) => split(useful[index]!.at, at))];
}

/** The stretches where `key` changes, each as the scroll positions between which it does so in a
 *  straight line. */
export function changes(points: readonly Waypoint[], key: keyof Pose): number[][] {
  const stretches: Waypoint[][] = [];
  for (const [index, point] of points.entries()) {
    const before = points[index - 1];
    if (!before || before[key] === point[key]) continue;
    const current = stretches.at(-1);
    if (current?.at(-1) === before) current.push(point);
    else stretches.push([before, point]);
  }
  return stretches.map((stretch) => samples(stretch, [key]));
}
