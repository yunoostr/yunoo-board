// What each inhabitant does. `work` runs on its own, `react` answers a click. Every act starts and
// ends at rest: `Actor.rest` puts everything back, even when the act is cut in the middle.
import { EASE_IN_OUT, EASE_OUT, FALL, between, pose } from "./engine";
import { Hand, type Spot } from "./hand";
import { DRAWINGS, type Resident, type ResidentName } from "./resident";

export type Act = (a: Resident) => Promise<void>;

interface Life {
  work: readonly Act[];
  react: readonly Act[];
}

/** For a part that only has to appear: it holds the value until the act rests. */
const shown: Keyframe[] = [{ opacity: 1 }, { opacity: 1 }];
const hidden: Keyframe[] = [{ opacity: 0 }, { opacity: 0 }];
const stretch = (from: number, to: number): Keyframe[] => [
  { transform: `scaleX(${from})` },
  { transform: `scaleX(${to})` },
];

/* Marin writes. */

/** The keys of the typewriter. */
const KEYS: Spot = [98, 104];

async function type(a: Resident, lines: number, speed = 1, hand?: Hand) {
  void a.look(
    [
      [-3, 1],
      [-3, 1],
    ],
    200,
  );
  const duration = 1500 / speed;
  const keys = speed > 2 ? 6 : 9;
  const tap = {
    duration: duration / keys / 2,
    iterations: keys * 2,
    direction: "alternate",
  } as const;
  for (let line = 0; line < lines; line++) {
    void hand?.type(11);
    void a.move("line", stretch(0, 1), { duration, easing: `steps(${keys})` });
    void a.move("typewriter", [pose(), pose(0, 1.2)], tap);
    // With a hand at work, the body only leans in.
    const bent = hand ? pose(-1, 0, -3) : pose(-1, -2.5, -4);
    void a.move(a.body, [pose(0, 0, -2), bent], { ...tap, easing: "ease-in-out" });
    await a.move("carriage", [pose(7), pose(-9)], { duration, easing: `steps(${keys})` });
    void a.move("sheet", [pose(0, -8 * line), pose(0, -8 * (line + 1))], 160);
    await a.move("carriage", [pose(-9), pose(7)], { duration: 220 / speed, easing: EASE_IN_OUT });
  }
}

async function readBack(a: Resident) {
  void a.move("carriage", [pose(7), pose()], 260);
  void a.move("sheet", [pose(0, -16), pose(0, -34)], { duration: 500, easing: EASE_IN_OUT });
  await a.move(a.body, [pose(), pose(-12, -2, -8)], 420);
  await a.look(
    [
      [-4, -3],
      [0, -3],
      [-4, -2],
      [0, -2],
      [-4, -1],
      [0, -1],
    ],
    1700,
  );
}

const marin: Life = {
  work: [
    async (a) => {
      const hand = await Hand.out(a, "type1", KEYS);
      await type(a, 3, 1, hand);
      await hand.away();
      await readBack(a);
      await a.eyes([1, 0.35, 0.35, 1], 900);
      await a.hop(16, 380);
    },
    // No. Into the bin, and start again.
    async (a) => {
      const hand = await Hand.out(a, "type1", KEYS);
      await type(a, 2, 1, hand);
      await hand.away();
      await readBack(a);
      await a.move(
        a.body,
        [pose(-12, -2, -8), pose(-8, 0, 3), pose(-12, 0, -6), pose(-8, 0, 3), pose(-4)],
        620,
      );
      void a.move("sheet", [pose(0, -34), { ...pose(0, -70), opacity: 0 }], 180);
      void a.effect(
        DRAWINGS.paperBall,
        [
          pose(87, 34, 0, 0.6),
          pose(50, 14, -200),
          { ...pose(20, 148, -420), easing: EASE_OUT },
          pose(44, 138, -520),
          pose(52, 150, -560),
          pose(54, 150, -560),
        ],
        { duration: 1300, easing: "linear" },
      );
      await a.hop(12, 360);
      await a.move(
        "sheet",
        [
          { ...pose(0, 48), opacity: 1 },
          { ...pose(), opacity: 1 },
        ],
        { duration: 520, delay: 300, easing: "steps(6)" },
      );
    },
  ],
  react: [
    // Jumps, and the sheet flies up to the ceiling.
    async (a) => {
      void a.eyes([1, 1.35, 1.35, 1], 1300);
      void a.move(
        "sheet",
        [
          { ...pose(), easing: EASE_OUT },
          { ...pose(0, -96), offset: 0.16 },
          { ...pose(2, -88), offset: 0.55 },
          pose(),
        ],
        2000,
      );
      void a.move("typewriter", [pose(), pose(0, -16, 4), pose(0, 0, -2), pose()], 460);
      await a.move(
        a.body,
        [
          { ...pose(), easing: EASE_OUT },
          { ...pose(0, -68, 7, 0.9, 1.12), offset: 0.26 },
          { ...pose(0, -64, -5, 1.06, 0.92), offset: 0.48, easing: FALL },
          { ...pose(0, 0, 0, 1.2, 0.76), offset: 0.7 },
          { ...pose(0, 0, 0, 0.96, 1.05), offset: 0.86 },
          pose(),
        ],
        1000,
      );
      await a.look(
        [
          [0, 0],
          [-4, -4],
          [-4, -4],
          [0, 2],
          [0, 2],
        ],
        1100,
      );
    },
    // A paper ball, straight at the visitor.
    async (a) => {
      void a.look(
        [
          [-3, 1],
          [0, 2],
          [0, 2],
        ],
        500,
      );
      await a.move(a.body, [pose(), pose(8, 0, 10, 1.05, 0.95)], 220);
      void a.move(a.body, [pose(8, 0, 10), pose(-10, -8, -12), pose()], 520);
      const flat = { ...pose(138, 74, 300, 5.4), opacity: 1 };
      await a.effect(DRAWINGS.paperBall, [pose(190, 80, 0, 0.5), flat], {
        duration: 300,
        easing: "ease-in",
      });
      await a.move(
        a.lastEffect,
        [
          flat,
          { ...pose(138, 74, 300, 6.2, 4.8), offset: 0.1 },
          { ...pose(138, 76, 300, 5.4), offset: 0.3 },
          { ...pose(138, 110, 304, 5.4), offset: 0.7 },
          { ...pose(138, 250, 312, 5.4), opacity: 1 },
        ],
        { duration: 1500, easing: "ease-in" },
      );
      await a.eyes([1, 0.3, 0.3, 1], 700);
    },
    // Carried away: the pages fly.
    async (a) => {
      for (let i = 0; i < 5; i++) {
        const landed = pose(30 + i * 52, 152, between(-200, 200), 1.3);
        void a.effect(
          DRAWINGS.page,
          [
            pose(87, 60, 0, 0.8),
            pose(40 + i * 46, 24 + (i % 2) * 20, between(-60, 60), 1.3),
            { ...landed, opacity: 1 },
            landed,
          ],
          { duration: 1500, delay: i * 190, easing: "ease-in-out" },
        );
      }
      void a.eyes([1, 1.25, 1.25, 1], 1500);
      await type(a, 3, 4.5);
      await a.move(
        a.body,
        [pose(), pose(0, 0, 0, 1.06, 0.92), pose(), pose(0, 0, 0, 1.05, 0.94), pose()],
        900,
      );
    },
  ],
};

/* Nour reviews. */

const newPage = (a: Resident, delay = 0) =>
  a.move(
    "page",
    [pose(0, -110), { ...pose(0, 5, 2), offset: 0.6 }, { ...pose(0, -2, -1), offset: 0.8 }, pose()],
    { duration: 640, delay, easing: "ease-out" },
  );

/** The lines of the page, and the place of the check, at the size they have at rest. */
const LINES = [61, 71, 82] as const;
const CHECK: Spot = [207, 103];

async function readLines(a: Resident, hand: Hand) {
  for (const y of LINES) {
    void a.look([[3, (y - 82) / 9]], 300);
    await hand.go([190, y + 3], 260);
    await hand.go([220, y + 3], { duration: 620, easing: "ease-in-out" });
    await a.wait(90);
  }
}

async function approve(a: Resident, hand: Hand) {
  await hand.go(CHECK, 380);
  await hand.tap();
  void a.move(
    "check",
    [
      { ...pose(0, 0, 0, 0.4), opacity: 1 },
      { ...pose(0, 0, 0, 1.25), opacity: 1 },
      { ...pose(), opacity: 1 },
    ],
    260,
  );
  await a.wait(420);
  await hand.away();
}

const nour: Life = {
  work: [
    // A new page. One finger follows the lines, then leaves the check.
    async (a) => {
      await a.move("page", [pose(), pose(0, 6), pose(0, -130)], {
        duration: 460,
        easing: EASE_IN_OUT,
      });
      void a.move("check", hidden, 1);
      await newPage(a);
      const hand = await Hand.out(a, "point", [190, LINES[0] + 3]);
      await readLines(a, hand);
      await approve(a, hand);
      await a.eyes([1, 0.35, 0.35, 1], 800);
    },
    // This one goes back. The next one is good.
    async (a) => {
      await a.move("page", [pose(), pose(0, 6), pose(0, -130)], {
        duration: 460,
        easing: EASE_IN_OUT,
      });
      void a.move("check", hidden, 1);
      await newPage(a);
      const hand = await Hand.out(a, "point", [190, LINES[1] + 3]);
      await hand.go([220, LINES[1] + 3], { duration: 620, easing: "ease-in-out" });
      await a.wait(200);
      void a.move(a.body, [pose(), pose(-4, 0, -4), pose(4, 0, 4), pose(-4, 0, -4), pose()], 900);
      await hand.refuse();
      void hand.go([166, 122], 420);
      await a.move(
        "page",
        [pose(), { ...pose(-4, 10, -18), offset: 0.3, easing: FALL }, pose(-30, 150, -80)],
        620,
      );
      await newPage(a, 200);
      await approve(a, hand);
    },
  ],
  react: [
    // Stamps its own forehead.
    async (a) => {
      void a.look(
        [
          [0, 0],
          [2, -4],
          [0, -5],
          [0, -5],
          [0, -5],
        ],
        1900,
      );
      await a.move(
        "stamp",
        [
          pose(),
          { ...pose(-80, -78, 20), easing: EASE_IN_OUT },
          { ...pose(-150, -96), offset: 0.7, easing: FALL },
          pose(-162, -62),
        ],
        640,
      );
      void a.move("forehead", shown, 1);
      void a.move(a.body, [pose(0, 0, 0, 1.16, 0.78), pose(0, 0, 0, 0.95, 1.06), pose()], 420);
      await a.move("stamp", [pose(-162, -62), pose(-110, -96, -10), pose()], 620);
      await a.eyes([1, 0.08, 1, 1, 0.08, 1], 700);
      await a.wait(900);
    },
    // Approved. Very large.
    async (a) => {
      await a.move(a.body, [pose(), pose(0, 0, 0, 1.1, 0.84)], 200);
      void a.move(
        a.body,
        [
          pose(0, 0, 0, 1.1, 0.84),
          { ...pose(0, -40, 0, 0.94, 1.08), easing: FALL },
          pose(0, 0, 0, 1.12, 0.84),
          pose(),
        ],
        520,
      );
      const stamped = pose(0, 0, -10);
      await a.move(
        "approval",
        [
          { ...pose(0, -20, -24, 2.1), opacity: 0 },
          { ...stamped, opacity: 1 },
        ],
        { duration: 240, delay: 150, easing: "ease-in" },
      );
      void a.move("page", [pose(), pose(0, -5, 5), pose(0, 2, -4), pose()], 340);
      void a.move("table", [pose(), pose(0, -4), pose()], 240);
      await a.move("approval", [stamped, pose(0, 0, -10, 1.06), stamped], 260);
      await a.wait(750);
      await a.move(
        "approval",
        [
          { ...stamped, opacity: 1 },
          { ...pose(0, 0, -10, 0.94), opacity: 0 },
        ],
        220,
      );
    },
    // Stamps everything in sight.
    async (a) => {
      const marks = [
        [60, 40],
        [112, 112],
        [148, 40],
        [206, 62],
        [90, 60],
        [240, 104],
      ] as const;
      const duration = marks.length * 210;
      void a.look(
        [
          [0, 0],
          [4, -3],
          [4, 3],
          [-3, -3],
          [4, 0],
          [0, 0],
        ],
        1500,
      );
      void a.move(a.body, [pose(0, 0, 0, 1.05, 0.93), pose(0, -7, 0, 0.98, 1.03)], {
        duration: 95,
        iterations: 14,
        direction: "alternate",
        easing: "ease-in-out",
      });
      const strokes = marks.flatMap(([x, y]) => [
        pose(x - 212, y - 150, -12),
        pose(x - 212, y - 122),
      ]);
      void a.move("stamp", [pose(), ...strokes, pose()], duration + 260);
      for (const [index, [x, y]] of marks.entries()) {
        const mark = pose(x, y, between(-25, 25), 1.2);
        void a.effect(
          DRAWINGS.check,
          [
            { ...mark, opacity: 0 },
            { ...mark, offset: 0.01 },
            { ...mark, offset: 0.85 },
            pose(x, y, 0, 1.1),
          ],
          { duration: 2400, delay: 230 + index * 205 },
        );
      }
      await a.wait(duration + 700);
      await a.eyes([1, 0.3, 0.3, 1], 800);
    },
  ],
};

/* Felix builds, with music. */

const CODE = ["code0", "code1", "code2", "code3", "code4", "code5"] as const;
const NOTE_COLORS = ["#3d5bd9", "#121318", "#e05a9c"] as const;

const playNote = (a: Resident, index: number) =>
  a.effect(
    DRAWINGS.note(NOTE_COLORS[index % 3]!),
    [
      { ...pose(between(176, 250), 78, -10, 0.6), opacity: 0 },
      pose(between(170, 256), 56, 12, 0.8),
      pose(between(166, 262), 34, -8, 0.8),
      pose(between(166, 262), 14, 8, 0.7),
    ],
    { duration: 1700, easing: "ease-out" },
  );

/** The keyboard, on the desk. */
const KEYBOARD: Spot = [124, 107];

const felix: Life = {
  work: [
    async (a) => {
      void a.look(
        [
          [-3, -1],
          [-3, -1],
        ],
        200,
      );
      for (const line of CODE) void a.move(line, stretch(0, 0), 1);
      const hand = await Hand.out(a, "type1", KEYBOARD);
      // The head keeps the beat, slowly: the fingers are what moves.
      void a.move(a.body, [pose(0, 0, -1), pose(-1, 1.5, -3, 1.01, 0.98)], {
        duration: 420,
        iterations: 14,
        direction: "alternate",
        easing: "ease-in-out",
      });
      for (const [index, line] of CODE.entries()) {
        if (index % 3 === 0) void playNote(a, index);
        void a.move(line, stretch(0, 1), { duration: 780, easing: "steps(6)" });
        await hand.type(6);
        await a.wait(170);
      }
      await hand.away();
      await a.eyes([1, 0.35, 0.35, 1], 800);
    },
    // A bug in the code.
    async (a) => {
      void a.move(
        "bug",
        [
          { ...pose(), opacity: 0 },
          { ...pose(8), opacity: 1, offset: 0.08 },
          { ...pose(84), opacity: 1 },
        ],
        { duration: 2400, easing: "steps(18)" },
      );
      await a.look(
        [
          [0, 0],
          [-5, 0],
          [-5, 0],
          [-2, 0],
          [-2, 1],
        ],
        2300,
      );
      void a.move("screen", [pose(), pose(), pose(0, -7, 1), pose(0, 2, -1), pose()], {
        duration: 520,
        delay: 250,
      });
      const fallen = pose(100, 74, 340);
      void a.move(
        "bug",
        [
          { ...pose(84), opacity: 1 },
          { ...pose(92, -20, 160), opacity: 1, easing: FALL },
          { ...fallen, opacity: 1 },
          { ...fallen, opacity: 0 },
        ],
        { duration: 760, delay: 330, easing: "linear" },
      );
      await a.hop(24, 480);
      await a.wait(500);
    },
  ],
  react: [
    // The chorus.
    async (a) => {
      for (let i = 0; i < 6; i++) {
        void a
          .wait(i * 210 + 1)
          .then(() => playNote(a, i))
          .catch(() => {});
      }
      const beat = { duration: 170, iterations: 12, direction: "alternate" } as const;
      void a.eyes([1, 0.12, 0.12, 0.12, 1], 2000);
      void a.move("screen", [pose(), pose(0, -5, 0.8)], beat);
      void a.move("cup", [pose(), pose(0, -11, -12)], beat);
      await a.move(a.body, [pose(-2, 4, -15, 1.05, 0.9), pose(4, -10, 11, 0.97, 1.06)], {
        ...beat,
        easing: "ease-in-out",
      });
    },
    // The screen crashes. One slap, and it runs again.
    async (a) => {
      void a.eyes([1, 1.35, 1.35], 300);
      void a.look(
        [
          [-3, -1],
          [-3, -1],
        ],
        200,
      );
      await a.move("crash", shown, 60);
      void a.move(a.body, [pose(0, 0, 0, 0.96, 1.05), pose(1, 0, 0, 0.96, 1.05)], {
        duration: 50,
        iterations: 14,
        direction: "alternate",
      });
      void a.effect(
        DRAWINGS.drop,
        [pose(238, 86, 0, 0.5), pose(246, 96, 0, 0.7), pose(250, 132, 0, 0.7)],
        900,
      );
      await a.wait(900);
      void a.move(
        a.body,
        [
          pose(),
          { ...pose(6, 0, 12), offset: 0.3 },
          { ...pose(-46, -14, -16), offset: 0.55 },
          pose(),
        ],
        620,
      );
      await a.wait(330);
      void a.eyes([1.35, 1], 200);
      void a.move("crash", hidden, 1);
      void a.move("success", shown, 1);
      await a.move(
        "screen",
        [pose(), pose(-8, -3, -7), pose(4, 0, 4), pose(0, 0, -2), pose()],
        480,
      );
      await a.hop(22, 420);
      await a.wait(350);
    },
    // A quick game.
    async (a) => {
      for (const part of ["game", "paddle", "ball"]) void a.move(part, shown, 1);
      const path = [
        [0, 0],
        [-34, -28],
        [-16, 0],
        [-14, -28],
        [8, 0],
        [8, -28],
        [28, 0],
        [28, -28],
        [0, 0],
      ] as const;
      const linear = { duration: 2900, easing: "linear" };
      void a.move(
        "ball",
        path.map(([x, y]) => pose(x, y)),
        linear,
      );
      void a.move(
        "paddle",
        [0, -20, -16, 0, 8, 8, 28, 28, 0].map((x) => pose(x)),
        linear,
      );
      for (let i = 0; i < 4; i++) {
        void a.move(`brick${i}`, [{ opacity: 1 }, { opacity: 0 }], {
          duration: 80,
          delay: linear.duration * (0.125 + i * 0.25),
        });
      }
      void a.look(
        path.map(([x, y]) => [-3 + x / 14, y / 9] as const),
        2900,
        "linear",
      );
      await a.move(
        a.body,
        [0, -5, -5, 0, 3, 3, 8, 8, 0].map((lean) => pose(lean, 0, lean)),
        2900,
      );
      await a.hop(30, 460);
    },
  ],
};

/* Colette announces. */

/** The foot of the rocket, at the size the poster has at rest. */
const LAUNCH: Spot = [116, 90];

const colette: Life = {
  work: [
    // One press, and the announcement leaves. The next one is already there.
    async (a) => {
      const hand = await Hand.out(a, "point", LAUNCH);
      void a.look([[-4, -2]], 200);
      await a.wait(260);
      await hand.tap();
      void hand.go([140, 108], 500);
      await a.move("rocket", [pose(), pose(-0.8), pose(0.8), pose(-0.8), pose(0.8), pose()], 420);
      for (let puff = 0; puff < 3; puff++) {
        const x = 96 + puff * 9;
        void a.effect(
          DRAWINGS.puff,
          [
            { ...pose(x + 8, 92, 0, 0.3), opacity: 1 },
            { ...pose(x - 8 + puff * 8, 102, 20, 0.9), opacity: 1, offset: 0.5 },
            pose(x - 12 + puff * 12, 106, 30, 1.1),
          ],
          { duration: 800, delay: 60 + puff * 50, easing: "ease-out" },
        );
      }
      void a.look(
        [
          [-4, -2],
          [-3, -5],
          [-3, -5],
          [-4, -2],
        ],
        1500,
      );
      await a.move("rocket", [{ ...pose(), easing: "ease-in" }, pose(0, -110)], 620);
      void a.move(
        a.body,
        [pose(), pose(0, 0, 0, 1.05, 0.93), pose(0, -14, 0, 0.97, 1.05), pose()],
        480,
      );
      await a.wait(520);
      await hand.away();
      await a.move(
        "rocket",
        [
          { ...pose(0, 0, 0, 0.5), opacity: 0 },
          { ...pose(0, 0, 0, 1.1), opacity: 1, offset: 0.65 },
          { ...pose(), opacity: 1 },
        ],
        360,
      );
      await a.eyes([1, 0.35, 0.35, 1], 800);
    },
    // Two letters, thrown one after the other.
    async (a) => {
      const hand = await Hand.out(a, "fist", [150, 122]);
      for (let i = 0; i < 2; i++) {
        if (i > 0) await hand.become("fist");
        void a.look(
          [
            [-3, 2],
            [-4, 0],
            [-5, -1],
          ],
          900,
        );
        const held = pose(124, 104, -8, 1.3);
        void a.effect(
          DRAWINGS.letter,
          [
            { ...held, opacity: 0 },
            { ...held, offset: 0.16 },
            { ...pose(136, 110, 6, 1.3), offset: 0.36, easing: EASE_OUT },
            { ...pose(70, 78, -16, 1.2), offset: 0.62, easing: "linear" },
            { ...pose(-20, 84, -24, 1.1), opacity: 1 },
          ],
          1400,
        );
        await a.wait(240);
        await hand.follow(
          [
            [150, 122],
            [162, 126],
            [118, 112],
          ],
          460,
        );
        await hand.become("open", 80);
        await a.wait(260);
        await hand.go([150, 122], 380);
      }
      await hand.away();
    },
  ],
  react: [
    // The poster falls on its head.
    async (a) => {
      void a.move(
        "poster",
        [
          pose(),
          { ...pose(0, 0, 40), offset: 0.14 },
          { ...pose(40, -26, 20, 1.3), offset: 0.3, easing: FALL },
          { ...pose(96, 48, 6, 1.75), offset: 0.46 },
          { ...pose(70, 48, -8, 1.75), offset: 0.6 },
          { ...pose(112, 48, 10, 1.75), offset: 0.76 },
          { ...pose(96, 40, 0, 1.75), offset: 0.84 },
          pose(),
        ],
        2600,
      );
      await a.move(
        a.body,
        [
          pose(),
          { ...pose(0, 0, 0, 1.05, 0.95), offset: 0.3 },
          { ...pose(0, 0, 0, 1.14, 0.84), offset: 0.48 },
          { ...pose(-26, 0, -9), offset: 0.6 },
          { ...pose(16, 0, 9), offset: 0.76 },
          { ...pose(0, -22), offset: 0.88 },
          pose(),
        ],
        2600,
      );
      await a.eyes([1, 0.08, 1, 0.08, 1], 620);
    },
    // A paper plane flies around the room.
    async (a) => {
      const flight = [
        [200, 84, -14],
        [120, 40, -30],
        [40, 46, -70],
        [26, 96, -170],
        [90, 128, -200],
        [170, 96, -214],
        [236, 52, -240],
        [200, 28, -330],
        [110, 34, -366],
        [60, 84, -420],
        [120, 112, -540],
        [205, 78, -560],
      ] as const;
      void a.effect(
        DRAWINGS.plane,
        flight.map(([x, y, angle]) => pose(x, y, angle, 1.25)),
        {
          duration: 2700,
          easing: "linear",
        },
      );
      void a.move(
        a.body,
        [0, -8, -6, 6, 4, -6, 0].map((lean) => pose(0, 0, lean)),
        2700,
      );
      await a.look(
        flight.map(([x, y]) => [(x - 214) / 40, (y - 138) / 28] as const),
        2700,
        "linear",
      );
      await a.hop(20, 440);
    },
    // Mail for everyone.
    async (a) => {
      await a.move(a.body, [pose(), pose(0, 0, 0, 1.12, 0.82)], 220);
      for (let i = 0; i < 6; i++) {
        const x = 30 + i * 44;
        void a.effect(
          DRAWINGS.letter,
          [
            { ...pose(214, 110, 0, 0.6), easing: EASE_OUT },
            { ...pose(36 + i * 42, 22 + (i % 3) * 12, between(-50, 50), 1.2), offset: 0.3 },
            { ...pose(x + between(-10, 6), 90, between(-30, 30), 1.2), offset: 0.64 },
            { ...pose(x, 152, between(-20, 20), 1.2), opacity: 1, offset: 0.9 },
            pose(x, 152, 0, 1.2),
          ],
          { duration: 2400, delay: i * 50 },
        );
      }
      await a.move(
        a.body,
        [
          { ...pose(0, 0, 0, 1.12, 0.82), easing: EASE_OUT },
          { ...pose(0, -44, 0, 0.9, 1.12), easing: FALL },
          pose(0, 0, 0, 1.12, 0.86),
          pose(),
        ],
        760,
      );
      await a.eyes([1, 0.3, 0.3, 0.3, 1], 1500);
    },
  ],
};

/* Paul watches the costs. */

/** The lights of the three servers on the top shelf. */
const LIGHTS: readonly Spot[] = [
  [140, 76],
  [188, 76],
  [236, 76],
];

const paul: Life = {
  work: [
    // Which one does nothing? This one. Off.
    async (a) => {
      const hand = await Hand.out(a, "think", [112, 66]);
      void a.look(
        [
          [2, -3],
          [4, -3],
          [3, -3],
          [4, -3],
        ],
        2400,
      );
      await hand.think(2);
      void hand.become("point");
      await hand.go(LIGHTS[1]!, 520);
      await a.wait(160);
      await hand.tap();
      await a.move("lights", [{ opacity: 1 }, { opacity: 0 }], 120);
      await a.wait(700);
      await hand.away();
      await a.hop(12, 360);
      await a.wait(900);
    },
    // Counts them.
    async (a) => {
      const hand = await Hand.out(a, "point", LIGHTS[0]!);
      for (const [index, light] of LIGHTS.entries()) {
        void a.look([[1 + index * 1.4, -3]], 240);
        if (index > 0) await hand.go(light, 360);
        void hand.tap();
        await a.move(
          `server${index}`,
          [
            pose(),
            { ...pose(0, -5, 2), offset: 0.4 },
            { ...pose(0, 0, -1.5), offset: 0.75 },
            pose(),
          ],
          420,
        );
        await a.wait(160);
      }
      await hand.away();
      await a.eyes([1, 0.35, 0.35, 1], 800);
    },
  ],
  react: [
    // A server falls. Caught, on the head.
    async (a) => {
      void a.eyes([1, 1.4, 1.4, 1.4, 1], 1900);
      const edge = pose(-14, 0, -24);
      const caught = pose(-24, 15, -90);
      await a.move("server0", [pose(), pose(0, 0, -16), pose(0, 0, 14), edge], 620);
      void a.move(
        "server0",
        [
          { ...edge, easing: FALL },
          { ...caught, offset: 0.4 },
          { ...pose(-24, 11, -90), offset: 0.55 },
          caught,
        ],
        700,
      );
      await a.move(
        a.body,
        [
          { ...pose(), easing: EASE_OUT },
          { ...pose(54, 0, 8), offset: 0.4 },
          { ...pose(54, 0, 0, 1.14, 0.84), offset: 0.55 },
          pose(54),
        ],
        700,
      );
      await a.wait(620);
      void a.move("server0", [caught, pose(-16, -26, -20), pose()], 640);
      await a.move(a.body, [pose(54), pose(54, 0, 0, 1.1, 0.86), pose(40, -14), pose()], 760);
    },
    // The third one makes a good hat.
    async (a) => {
      const worn = pose(-180, 20, -360, 2);
      await a.look(
        [
          [0, 0],
          [4, -3],
        ],
        260,
      );
      void a.move(
        "server2",
        [pose(), { ...pose(-90, -44, -200, 1.4), offset: 0.55, easing: FALL }, worn],
        700,
      );
      await a.wait(560);
      await a.move(
        a.body,
        [pose(), pose(0, 0, 0, 1.14, 0.8), pose(0, 0, 0, 0.97, 1.04), pose()],
        460,
      );
      await a.look(
        [
          [0, 0],
          [-4, 0],
          [4, 0],
          [0, 0],
        ],
        1200,
      );
      void a.move("server2", [worn, { ...pose(-180, -12, -340, 2), offset: 0.3 }, pose()], 900);
      await a.hop(26, 480);
      await a.wait(300);
    },
    // Juggles.
    async (a) => {
      const circle = Array.from({ length: 9 }, (_, i) => {
        const angle = (i / 4 + 1) * Math.PI;
        return [62 + Math.cos(angle) * 44, 66 + Math.sin(angle) * 40, i * 90] as const;
      });
      const juggled = [
        ["server3", 146, 127],
        ["server1", 194, 81],
        ["server4", 194, 127],
      ] as const;
      for (const [index, [server, homeX, homeY]] of juggled.entries()) {
        const shift = Math.round((index * 8) / 3);
        const path = [...circle.slice(shift), ...circle.slice(1, shift + 1)].map(([x, y, angle]) =>
          pose(x - homeX, y + 10 - homeY, angle, 0.8),
        );
        const juggle = async () => {
          await a.move(server, [pose(), path[0]!], { duration: 420, delay: index * 90 });
          await a.move(server, [...path, ...path.slice(1)], { duration: 2250, easing: "linear" });
          await a.move(server, [path[0]!, pose(0, -24), pose()], 560);
        };
        void juggle().catch(() => {});
      }
      void a.look(
        [
          [0, -4],
          [3, -4],
          [-3, -4],
          [3, -4],
          [-3, -4],
          [0, -4],
        ],
        2900,
      );
      const sway = Array.from({ length: 15 }, (_, i) =>
        i % 2 ? pose(2, 0, 4, 1.03, 0.96) : pose(-2, 0, -4),
      );
      await a.move(a.body, sway, 2900);
      await a.hop(16, 400);
    },
  ],
};

/* Zoé hands out the work. */

const CARDS = [0, 1, 2, 3, 4, 5, 6] as const;

/** Takes a card, carries it, lets go. `next` is the color of the column it lands in. */
async function carry(a: Resident, hand: Hand, card: 0 | 3, from: Spot, by: Spot) {
  await hand.go(from, 420);
  await hand.become("fist");
  const to: Spot = [from[0] + by[0], from[1] + by[1]];
  const path = { duration: 620, easing: EASE_IN_OUT };
  void a.look(
    [
      [3, -3],
      [4, -1],
    ],
    620,
  );
  void a.move(`card${card}`, [pose(), pose(...by)], path);
  await hand.go(to, path);
  void a.move(`next${card}`, [{ opacity: 0 }, { opacity: 1 }], 160);
  await hand.become("open");
  await a.wait(220);
}

const zoe: Life = {
  work: [
    // The finished card leaves, the two others move on, a new one arrives. The board ends as it began.
    async (a) => {
      void a.look([[4, -3]], 300);
      await a.move(
        "card4",
        [pose(), { ...pose(0, -6, 4, 1.08), offset: 0.3 }, { ...pose(44, -6, 12), opacity: 0 }],
        { duration: 560, easing: "ease-in" },
      );
      const hand = await Hand.out(a, "open", [193, 93]);
      // By the lower edge, so the card stays in sight.
      await carry(a, hand, 3, [193, 93], [46, -22]);
      await carry(a, hand, 0, [147, 71], [46, 22]);
      await hand.away();
      // Each card goes back under another name, at the same place and in the same color.
      for (const card of [0, 3, 4])
        void a.move(
          `card${card}`,
          [
            { ...pose(), opacity: 1 },
            { ...pose(), opacity: 1 },
          ],
          1,
        );
      for (const card of [0, 3]) void a.move(`next${card}`, hidden, 1);
      await a.move(
        "card0",
        [
          { ...pose(0, 0, 0, 0.5), opacity: 0 },
          { ...pose(0, 0, 0, 1.12), opacity: 1, offset: 0.6 },
          { ...pose(), opacity: 1 },
        ],
        320,
      );
      await a.eyes([1, 0.35, 0.35, 1], 800);
    },
  ],
  react: [
    // The whole board falls. One hop, and everything goes back up.
    async (a) => {
      const fallen = [
        [0, 88, 12],
        [6, 64, -20],
        [-20, 90, 24],
        [-8, 60, -8],
        [-40, 88, 16],
        [-28, 74, -26],
        [-70, 46, 30],
      ] as const;
      for (const card of CARDS) {
        const [x, y, angle] = fallen[card];
        void a.move(
          `card${card}`,
          [
            { ...pose(), easing: FALL },
            { ...pose(x, y, angle), offset: 0.7 },
            { ...pose(x, y - 6, angle * 1.2), offset: 0.82 },
            pose(x, y, angle),
          ],
          { duration: 620, delay: card * 45 },
        );
      }
      void a.eyes([1, 1.35, 1.35, 1], 1600);
      await a.wait(1500);
      await a.move(a.body, [pose(), pose(0, 0, 0, 1.1, 0.84)], 200);
      for (const card of CARDS) {
        void a.move(
          `card${card}`,
          [pose(...fallen[card]), { ...pose(0, -8), offset: 0.75 }, pose()],
          { duration: 520, delay: 160 + card * 60 },
        );
      }
      await a.move(
        a.body,
        [
          { ...pose(0, 0, 0, 1.1, 0.84), easing: EASE_OUT },
          { ...pose(0, -36, 0, 0.94, 1.08), easing: FALL },
          pose(0, 0, 0, 1.1, 0.88),
          pose(),
        ],
        700,
      );
      await a.wait(460);
    },
    // The cards dance in a ring above its head.
    async (a) => {
      const homes = [
        [147, 56],
        [147, 78],
        [193, 56],
        [193, 78],
        [239, 56],
        [239, 78],
        [239, 100],
      ] as const;
      for (const card of CARDS) {
        const [x, y] = homes[card];
        const ring = Array.from({ length: 17 }, (_, step) => {
          const angle = (step / 8 + card / 3.5) * Math.PI;
          return pose(
            70 + Math.cos(angle) * 50 - x,
            58 + Math.sin(angle) * 18 - y,
            Math.cos(angle) * 10,
            0.72,
          );
        });
        void a.move(`card${card}`, [pose(), ...ring, pose()], {
          duration: 2600,
          easing: "linear",
          delay: card * 30,
        });
      }
      void a.look(
        [
          [4, -4],
          [0, -5],
          [-4, -4],
          [0, -5],
          [4, -4],
          [0, -5],
          [-4, -4],
          [0, 0],
        ],
        2600,
      );
      await a.move(
        a.body,
        [0, 6, -6, 6, -6, 0].map((lean) => pose(0, 0, lean)),
        2900,
      );
    },
    // The plant had too much water.
    async (a) => {
      void a.look(
        [
          [0, 0],
          [4, 2],
          [4, -2],
          [0, -5],
          [-3, -3],
          [3, -3],
          [0, 0],
        ],
        3000,
      );
      void a.move(
        "plant",
        [
          pose(),
          { ...pose(0, 0, 4, 1.5, 1.9), offset: 0.18 },
          { ...pose(0, 0, -3, 1.5, 1.8), offset: 0.26 },
          { ...pose(-28, 0, 5, 4.2, 4.4), offset: 0.48 },
          { ...pose(-28, 0, -3, 4.2, 4.3), offset: 0.7 },
          { ...pose(-28, 0, 2, 4.2, 4.4), offset: 0.82 },
          pose(),
        ],
        3200,
      );
      await a.move(
        a.body,
        [
          pose(),
          { ...pose(-4, 0, -5), offset: 0.3 },
          { ...pose(-10, 0, -9, 0.96, 1.03), offset: 0.5 },
          { ...pose(-10, 0, -9), offset: 0.8 },
          { ...pose(0, -24), offset: 0.92 },
          pose(),
        ],
        3200,
      );
    },
  ],
};

/* Ines draws. */

const IDEA = ["idea0", "idea1", "idea2"] as const;
const OTHER = ["other0", "other1", "other2"] as const;
type Stroke = (typeof IDEA | typeof OTHER)[number];
/** Where the pen starts and ends, in units of the canvas, for each part of a screen. */
const STROKES: Record<Stroke, readonly [Spot, Spot]> = {
  idea0: [
    [12, 12],
    [69, 30],
  ],
  idea1: [
    [13, 41],
    [43, 41],
  ],
  idea2: [
    [12, 52],
    [35, 52],
  ],
  other0: [
    [12, 12],
    [34, 52],
  ],
  other1: [
    [44, 16],
    [66, 26],
  ],
  other2: [
    [43, 51],
    [68, 51],
  ],
};

/** From the canvas to the attic. On phones the canvas is smaller, and closer to her. */
const onCanvas = (a: Resident, [x, y]: Spot): Spot =>
  a.narrow ? [66.9 + x * 0.62, 92.6 + y * 0.62] : [190 + x, 75 + y];

async function redraw(a: Resident, hand: Hand, from: readonly Stroke[], to: readonly Stroke[]) {
  for (const [index, stroke] of from.toReversed().entries()) {
    void a.move(
      stroke,
      [
        { ...pose(), opacity: 1 },
        { ...pose(0, 0, 0, 0.9), opacity: 0 },
      ],
      { duration: 160, delay: index * 70 },
    );
  }
  await a.wait(460);
  for (const [index, stroke] of to.entries()) {
    const [start, end] = STROKES[stroke];
    await hand.go(onCanvas(a, start), 320);
    void a.look(
      [
        [-5, index - 2],
        [-4, index],
      ],
      560,
    );
    const timing = { duration: 620, easing: "ease-in-out" };
    void a.move(
      stroke,
      [
        { ...pose(0, 0, 0, 0, 1), opacity: 1 },
        { ...pose(), opacity: 1 },
      ],
      timing,
    );
    await hand.go(onCanvas(a, end), timing);
    await a.wait(140);
  }
}

const ines: Life = {
  work: [
    async (a) => {
      const hand = await Hand.out(a, "draw", onCanvas(a, [40, 62]), a.narrow ? 60 : 0);
      await redraw(a, hand, IDEA, OTHER);
      void hand.go(onCanvas(a, [56, 66]), 420);
      await a.move(a.body, [pose(), pose(6, 0, 8), pose(6, 0, 8), pose()], 1300);
      await a.wait(500);
      await redraw(a, hand, OTHER, IDEA);
      await hand.away();
      await a.eyes([1, 0.35, 0.35, 1], 700);
    },
    async (a) => {
      await a.look(
        [
          [0, 0],
          [-5, -1],
          [-5, 2],
          [4, 0],
          [0, 0],
        ],
        2000,
      );
      await a.move(a.body, [pose(), pose(0, 0, -7), pose(0, 0, 7), pose()], 1400);
    },
  ],
  react: [
    // Draws the visitor: a pointer, or a finger.
    async (a) => {
      await a.look(
        [
          [0, 0],
          [0, 4],
          [0, 4],
          [-5, 0],
        ],
        800,
      );
      for (const stroke of IDEA) void a.move(stroke, [{ opacity: 1 }, { opacity: 0 }], 80);
      void a.move(a.body, [pose(0, 0, -4), pose(-6, -5, -10)], {
        duration: 110,
        iterations: 8,
        direction: "alternate",
      });
      await a.move(
        "visitor",
        [
          { ...pose(0, 0, -6, 0.5), opacity: 0 },
          { ...pose(0, 0, 3, 1.06), opacity: 1 },
          { ...pose(), opacity: 1 },
        ],
        { duration: 620, delay: 380 },
      );
      await a.hop(18, 440);
      void a.move("stand", [pose(), pose(0, -6, 3), pose(0, 0, -2), pose()], 420);
      await a.wait(1100);
      await a.move("visitor", [{ opacity: 1 }, { opacity: 0 }], 160);
    },
    // Comes to have a close look.
    async (a) => {
      const close = pose(26, 10, 5, 1.6);
      await a.move(a.body, [pose(), { ...pose(0, 0, 0, 1.06, 0.9), offset: 0.25 }, close], 520);
      await a.look(
        [
          [0, 0],
          [-6, 0],
          [6, 0],
          [0, 3],
          [0, 3],
        ],
        1500,
      );
      await a.eyes([1, 0.08, 1, 1, 0.08, 1], 700);
      await a.move(a.body, [close, pose(0, -8, 4, 0.96), pose()], 460);
    },
    // Too much paint.
    async (a) => {
      const colors = ["#e0744f", "#ffcf4d", "#5b7cf6", "#e05a9c", "#1f9d6b", "#8b5cf6"];
      const spots = a.narrow
        ? ([
            [108, 82],
            [206, 84],
            [158, 46],
            [66, 116],
            [252, 116],
            [160, 108],
          ] as const)
        : ([
            [326, 46],
            [300, 74],
            [474, 104],
            [250, 92],
            [520, 128],
            [204, 120],
          ] as const);
      await a.move(a.body, [pose(), pose(0, 0, 0, 1.14, 0.8)], 260);
      void a.move(
        a.body,
        [
          { ...pose(0, 0, 0, 1.14, 0.8), easing: EASE_OUT },
          { ...pose(0, -104, 180, 0.96), offset: 0.45, easing: FALL },
          { ...pose(0, 0, 360, 1.1, 0.88), offset: 0.85 },
          pose(0, 0, 360),
        ],
        760,
      );
      for (const [index, [x, y]] of spots.entries()) {
        const turn = index * 47;
        void a.effect(
          DRAWINGS.splash(colors[index]!),
          [
            { ...pose(a.x + 50, a.y + 48, 0, 0.3), easing: EASE_OUT },
            { ...pose(x, y, turn, 1.9), offset: 0.14 },
            { ...pose(x, y, turn, 1.7), offset: 0.2 },
            { ...pose(x, y + 3, turn, 1.7), offset: 0.85 },
            pose(x, y + 5, turn, 1.7),
          ],
          { duration: 2800, delay: 120 + index * 40 },
        );
      }
      await a.wait(1000);
      await a.eyes([1, 0.08, 1, 0.08, 1], 700);
      await a.wait(1100);
    },
  ],
};

export const LIVES: Record<ResidentName, Life> = { ines, marin, felix, colette, nour, paul, zoe };
