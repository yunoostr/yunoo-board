// What each inhabitant does. `work` runs on its own, `react` answers a click. Every act starts and
// ends at rest: `Actor.rest` puts everything back, even when the act is cut in the middle.
import { EASE_IN_OUT, EASE_OUT, FALL, between, pose } from "./engine";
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

async function type(a: Resident, lines: number, speed = 1) {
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
    void a.move("line", stretch(0, 1), { duration, easing: `steps(${keys})` });
    void a.move("typewriter", [pose(), pose(0, 1.2)], tap);
    void a.move(a.body, [pose(0, 0, -2), pose(-1, -2.5, -4)], { ...tap, easing: "ease-in-out" });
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
      await type(a, 3);
      await readBack(a);
      await a.eyes([1, 0.35, 0.35, 1], 900);
      await a.hop(16, 380);
    },
    // No. Into the bin, and start again.
    async (a) => {
      await type(a, 2);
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

async function stamp(a: Resident) {
  void a.look(
    [
      [3, -2],
      [3, -2],
    ],
    200,
  );
  void a.move(
    a.body,
    [
      pose(),
      { ...pose(0, 0, 0, 1.07, 0.9), offset: 0.3 },
      { ...pose(6, -24, 5, 0.95, 1.07), offset: 0.62, easing: FALL },
      { ...pose(4, 0, 2, 1.12, 0.86), offset: 0.82 },
      pose(),
    ],
    900,
  );
  await a.move(
    "stamp",
    [
      pose(),
      { ...pose(27, -66, -14), offset: 0.45, easing: EASE_IN_OUT },
      { ...pose(27, -74, -14), offset: 0.66, easing: FALL },
      pose(27, -36),
    ],
    720,
  );
  void a.move("check", shown, 1);
  void a.move("page", [pose(), pose(0, 3, 0, 1.03, 0.97), pose()], 200);
  await a.wait(120);
  await a.move("stamp", [pose(27, -36), pose(20, -60, -10), pose()], 480);
}

const newPage = (a: Resident, delay = 0) =>
  a.move(
    "page",
    [pose(0, -110), { ...pose(0, 5, 2), offset: 0.6 }, { ...pose(0, -2, -1), offset: 0.8 }, pose()],
    { duration: 640, delay, easing: "ease-out" },
  );

const nour: Life = {
  work: [
    // Approved. The page leaves and the next one comes.
    async (a) => {
      await a.look(
        [
          [0, 0],
          [4, -3],
          [4, -1],
          [4, -3],
          [4, 0],
        ],
        1500,
      );
      await stamp(a);
      await a.wait(500);
      await a.move("page", [pose(), pose(0, 6), pose(0, -110)], {
        duration: 460,
        easing: EASE_IN_OUT,
      });
      void a.move("check", hidden, 1);
      await newPage(a);
    },
    // Hesitates, then says no.
    async (a) => {
      await a.look(
        [
          [0, 0],
          [4, -3],
          [4, 0],
          [4, -2],
          [4, 1],
        ],
        1600,
      );
      void a.move(
        "stamp",
        [pose(), pose(27, -62, -10), pose(27, -52, -10), pose(27, -62, -10), pose()],
        1800,
      );
      await a.move(a.body, [pose(), pose(4, 0, 5), pose(4, 0, 5), pose()], 1500);
      await a.move(
        a.body,
        [pose(), pose(-5, 0, -5), pose(5, 0, 5), pose(-5, 0, -5), pose(5, 0, 5), pose()],
        760,
      );
      await a.move(
        "page",
        [pose(), { ...pose(-4, 10, -18), offset: 0.3, easing: FALL }, pose(-30, 130, -80)],
        620,
      );
      await newPage(a, 300);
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
      void a.move(a.body, [pose(0, 0, -1), pose(-2, 2.5, -5, 1.02, 0.95)], {
        duration: 290,
        iterations: 18,
        direction: "alternate",
        easing: "ease-in-out",
      });
      for (const line of CODE) void a.move(line, stretch(0, 0), 1);
      for (const [index, line] of CODE.entries()) {
        if (index % 2 === 0) void playNote(a, index);
        await a.move(line, stretch(0, 1), { duration: 620, easing: "steps(7)" });
        await a.wait(180);
      }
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

const colette: Life = {
  work: [
    // The poster slips. One jump, and it hangs straight.
    async (a) => {
      await a.move(
        "poster",
        [pose(), pose(0, 0, 26), pose(0, 0, 14), pose(0, 0, 22), pose(0, 0, 19)],
        900,
      );
      await a.look(
        [
          [0, 0],
          [-4, -4],
          [-4, -4],
        ],
        700,
      );
      await a.move(a.body, [pose(), pose(-20, 0, -6), pose(-20, 0, -4)], 320);
      void a.move(
        "poster",
        [pose(0, 0, 19), pose(0, 0, 19), { ...pose(0, 0, -6), offset: 0.6 }, pose(0, 0, 2), pose()],
        900,
      );
      await a.move(
        a.body,
        [
          { ...pose(-20, 0, -4), easing: EASE_OUT },
          { ...pose(-72, -52, -10, 0.94, 1.08), easing: FALL },
          { ...pose(-44, 0, 0, 1.12, 0.86), offset: 0.72 },
          pose(-44),
        ],
        900,
      );
      await a.eyes([1, 0.35, 0.35, 1], 800);
      await a.move(a.body, [pose(-44), pose(-22, -14, 4), pose()], 480);
    },
    // Three letters on their way out.
    async (a) => {
      for (let i = 0; i < 3; i++) {
        void a.look(
          [
            [-3, 2],
            [-4, -2],
            [-5, -1],
          ],
          800,
        );
        void a.effect(
          DRAWINGS.letter,
          [
            { ...pose(100, 104), opacity: 0 },
            { ...pose(100, 92, -6, 1.1), offset: 0.15 },
            { ...pose(54, 62, -18), offset: 0.6 },
            { ...pose(-16, 74, -30, 0.9), opacity: 1 },
          ],
          1050,
        );
        await a.hop(10, 420);
        await a.wait(420);
      }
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

/* Paul looks after the supplies. */

const paul: Life = {
  work: [
    // Counts the pots.
    async (a) => {
      for (const index of [0, 1, 3]) {
        void a.look([[1 + index * 1.1, -3]], 240);
        void a.move(
          `pot${index}`,
          [
            pose(),
            { ...pose(0, -11, 6), offset: 0.4 },
            { ...pose(0, 0, -4), offset: 0.75 },
            pose(),
          ],
          460,
        );
        await a.move(a.body, [pose(), pose(0, -3, 2), pose()], 400);
        await a.wait(160);
      }
      await a.eyes([1, 0.35, 0.35, 1], 800);
    },
    // Swaps two of them, then changes its mind.
    async (a) => {
      await a.look(
        [
          [0, 0],
          [2, -3],
          [3, -3],
        ],
        900,
      );
      void a.move("pot0", [pose(), pose(18, -34, 14), pose(38)], 760);
      await a.move("pot1", [pose(), pose(-20, 8, -12), pose(-38)], 760);
      await a.move(a.body, [pose(), pose(-4, 0, -9), pose(-4, 0, -9), pose()], 1200);
      void a.move("pot0", [pose(38), pose(18, -34, -14), pose()], 760);
      await a.move("pot1", [pose(-38), pose(-20, 8, 12), pose()], 760);
    },
  ],
  react: [
    // A vase falls. Caught, on the head.
    async (a) => {
      void a.eyes([1, 1.4, 1.4, 1.4, 1], 1900);
      const edge = pose(-4, 0, -24);
      const caught = pose(-26, 12, -60);
      await a.move("pot0", [pose(), pose(0, 0, -16), pose(0, 0, 14), edge], 620);
      void a.move(
        "pot0",
        [
          { ...edge, easing: FALL },
          { ...caught, offset: 0.4 },
          { ...pose(-26, 8, -60), offset: 0.55 },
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
      void a.move("pot0", [caught, pose(-16, -26, -20), pose()], 640);
      await a.move(a.body, [pose(54), pose(54, 0, 0, 1.1, 0.86), pose(40, -14), pose()], 760);
    },
    // The bowl makes a good hat.
    async (a) => {
      const worn = pose(-188, 20, -180, 2.5);
      await a.look(
        [
          [0, 0],
          [4, -3],
        ],
        260,
      );
      void a.move(
        "pot3",
        [pose(), { ...pose(-90, -44, -120, 1.5), offset: 0.55, easing: FALL }, worn],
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
      void a.move("pot3", [worn, { ...pose(-188, -12, -170, 2.5), offset: 0.3 }, pose()], 900);
      await a.hop(26, 480);
      await a.wait(300);
    },
    // Juggles.
    async (a) => {
      const circle = Array.from({ length: 9 }, (_, i) => {
        const angle = (i / 4 + 1) * Math.PI;
        return [62 + Math.cos(angle) * 44, 66 + Math.sin(angle) * 40, i * 90] as const;
      });
      const pots = [
        ["pot4", 144, 117],
        ["pot1", 180, 75],
        ["pot5", 179, 121],
      ] as const;
      for (const [index, [pot, homeX, homeY]] of pots.entries()) {
        const shift = Math.round((index * 8) / 3);
        const path = [...circle.slice(shift), ...circle.slice(1, shift + 1)].map(([x, y, angle]) =>
          pose(x - homeX, y - homeY, angle, 0.95),
        );
        const juggle = async () => {
          await a.move(pot, [pose(), path[0]!], { duration: 420, delay: index * 90 });
          await a.move(pot, [...path, ...path.slice(1)], { duration: 2250, easing: "linear" });
          await a.move(pot, [path[0]!, pose(0, -24), pose()], 560);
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

const zoe: Life = {
  work: [
    // Gives one card, then moves two others along.
    async (a) => {
      for (const card of ["card4", "card3", "card0"]) {
        void a.look(
          [
            [3, -3],
            [4, 0],
          ],
          700,
        );
        void a.move(a.body, [pose(), pose(3, 0, 5), pose(5, -6, 7), pose()], 700);
        const path =
          card === "card4"
            ? [pose(), pose(8, -6, 6, 1.1), { ...pose(60, -4, 20), opacity: 0 }]
            : [pose(), pose(23, -6, 5, 1.1), pose(46, 40, -3, 1.1), pose(46, 44)];
        await a.move(card, path, { duration: 760, easing: "ease-in-out" });
        await a.wait(480);
      }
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

const VASE = ["vase0", "vase1"] as const;
const HOUSE = ["house0", "house1", "house2", "house3"] as const;

async function redraw(a: Resident, from: readonly string[], to: readonly string[]) {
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
    void a.move(a.body, [pose(), pose(-5, -3, -7), pose(-2, 0, 3), pose(-5, -2, -6), pose()], 560);
    void a.look(
      [
        [-4, index - 1],
        [-5, index - 2],
        [-4, index],
      ],
      560,
    );
    await a.move(
      stroke,
      [
        { ...pose(0, 0, -4, 0.6), opacity: 0 },
        { ...pose(0, 0, 2, 1.08), opacity: 1 },
        { ...pose(), opacity: 1 },
      ],
      380,
    );
    await a.wait(260);
  }
}

const ines: Life = {
  work: [
    async (a) => {
      await redraw(a, VASE, HOUSE);
      await a.move(a.body, [pose(), pose(6, 0, 8), pose(6, 0, 8), pose()], 1300);
      await a.wait(900);
      await redraw(a, HOUSE, VASE);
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
      for (const stroke of VASE) void a.move(stroke, [{ opacity: 1 }, { opacity: 0 }], 80);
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
      void a.move("easel", [pose(), pose(0, -6, 3), pose(0, 0, -2), pose()], 420);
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
