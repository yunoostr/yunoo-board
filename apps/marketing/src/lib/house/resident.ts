import { Actor, EASE_OUT, FALL, type Timing, between, pose } from "./engine";

export type ResidentName = "ines" | "marin" | "felix" | "colette" | "nour" | "paul" | "zoe";

/** How far the eyes may move. Glasses and the magnifier leave less room. */
const GAZE: Partial<Record<ResidentName, number>> = { nour: 0.5, ines: 0.4 };

/** One inhabitant of the house, with the room around it. */
export class Resident extends Actor {
  readonly button: HTMLButtonElement;
  /** Jumps on a click or when the folder lands, on top of whatever the body is doing. */
  readonly jump: HTMLElement;
  readonly body: HTMLElement;
  readonly bot: SVGElement;
  /** The folder on its head. */
  readonly folder: SVGElement;
  readonly ring: HTMLElement;
  readonly lamp: HTMLElement | null;
  readonly gaze: number;
  /** Stays awake all night. */
  nightOwl = false;
  asleep = false;
  greeted = false;
  /** Out of the house: she travels down the page, and her room is empty. */
  away = false;
  /** Acts played since the last click, to go back to sleep at night. */
  acts = 0;
  /** When the current reaction started, or 0. */
  reactingSince = 0;
  lampUsedAt = -Infinity;
  /** The phone has a narrower attic. */
  narrow = false;
  /** Where its object is, so its hand comes out on that side. */
  readonly faces: "left" | "right";
  /** Where the body stands in the room, in units of the drawing. */
  x = 0;
  y = 0;

  constructor(
    readonly name: ResidentName,
    room: HTMLElement,
  ) {
    super(room, [...room.querySelectorAll<HTMLElement>(".effect")]);
    const find = <T extends Element>(selector: string) => room.querySelector<T>(selector)!;
    this.button = find(".resident");
    this.jump = find(".resident-jump");
    this.body = find(".resident-body");
    this.bot = find(".bot");
    this.folder = find(".resident-folder");
    this.ring = find(".ring");
    this.lamp = room.querySelector(".lamp");
    this.gaze = GAZE[name] ?? 1;
    this.faces = find(".hand").classList.contains("hand-mirrored") ? "right" : "left";
  }

  /** `1` is open, `0.08` closed, more than `1` surprised. */
  eyes(values: number[], timing: number | KeyframeAnimationOptions): Promise<Animation> {
    const options = typeof timing === "number" ? { duration: timing } : timing;
    return this.move(this.bot, { "--eye": values.map(String) }, { easing: "ease-out", ...options });
  }

  look(points: ReadonlyArray<readonly [number, number]>, duration: number, easing = "ease-in-out") {
    const axis = (index: 0 | 1) => points.map((point) => String(point[index] * this.gaze));
    return this.move(this.bot, { "--look-x": axis(0), "--look-y": axis(1) }, { duration, easing });
  }

  hop(height = 26, duration = 420) {
    return this.move(
      this.body,
      [
        pose(),
        { ...pose(0, 0, 0, 1.08, 0.88), offset: 0.18, easing: EASE_OUT },
        { ...pose(0, -height, 0, 0.95, 1.06), offset: 0.5, easing: FALL },
        { ...pose(0, 0, 0, 1.1, 0.88), offset: 0.78 },
        pose(),
      ],
      duration * 1.25,
    );
  }

  /** Plays a pose on the jump layer, over the current act. */
  bounce(frames: Keyframe[], timing: Timing) {
    const options = typeof timing === "number" ? { duration: timing } : timing;
    this.jump.animate(frames, { easing: EASE_OUT, ...options });
  }

  blink(duration = 190) {
    this.bot.animate({ "--eye": ["1", "0.08", "1"] }, duration);
  }
}

const icon = (body: string, box = "0 0 24 24") => `<svg viewBox="${box}">${body}</svg>`;
const line = (path: string, color: string, width: number) =>
  `<path d="${path}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

/** The small things that fly around. */
export const DRAWINGS = {
  note: (color: string) =>
    icon(
      `<path d="M8 19V5l11-2v14" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round"/><path d="M1.5 19a4 3.2 0 1 1 8 0 4 3.2 0 1 1-8 0m11-2a4 3.2 0 1 1 8 0 4 3.2 0 1 1-8 0" fill="${color}"/>`,
    ),
  paperBall: icon(
    `<path d="m3 9 4-5 6-2 6 3 3 6-2 7-6 4-7-1-5-5Z" fill="#fff"/><path d="m3 9 7 2 3-9 1 9h8l-7 4-1 7-5-6H2l4-5Z" fill="#dfe4f1"/><path d="M10 11h4l1 4-6 1Z" fill="#fff"/>`,
  ),
  page: icon(
    `<path d="M4 1h16v22H4Z" fill="#fff"/>${line("M7 6h10M7 10h8M7 14h10", "#a9b1c9", 1.6)}`,
  ),
  check: icon(
    `<circle cx="12" cy="12" r="11" fill="#1f9d6b"/>${line("m7 12 3.5 3.6 7-7.2", "#fff", 2.8)}`,
  ),
  drop: icon(`<path d="M12 3c5 7 7 10 7 13a7 7 0 0 1-14 0c0-3 2-6 7-13" fill="#5b7cf6"/>`),
  letter: icon(`<path d="M1 5h22v15H1Z" fill="#fff"/>${line("m2 6 10 8 10-8", "#a9b1c9", 1.6)}`),
  plane: icon(
    `<path d="M1 12 23 3 14 21l-4-6Z" fill="#fff"/><path d="m10 15 13-12-9 18Z" fill="#c7cde2"/>`,
  ),
  snore: icon(line("M5 5h13L5 19h13", "#fff", 3.6)),
  splash: (color: string) =>
    icon(
      `<path d="M12 2c3 0 3 4 6 4s4 3 2 5 2 3 1 6-4 1-5 3-5 2-6 0-4 1-6-1 0-4-2-6 1-4 2-5 0-5 3-5 2-1 5-1" fill="${color}"/><circle cx="3" cy="4" r="1.8" fill="${color}"/><circle cx="22" cy="21" r="1.4" fill="${color}"/>`,
    ),
  smoke: icon(
    `<path d="M7 20a6 6 0 0 1-1-11.5A7 7 0 0 1 18.5 8 6 6 0 0 1 17 20Z" fill="#eef3ff"/>`,
  ),
  puff: icon(`<circle cx="12" cy="12" r="10" fill="#fff"/>`),
  smokeRing: icon(`<circle cx="12" cy="12" r="9" fill="none" stroke="#eef3ff" stroke-width="4"/>`),
  confetti: (color: string) => icon(`<path d="M1 1h8v12H1Z" fill="${color}"/>`, "0 0 10 14"),
};

/** At night: breathes slowly, and snores. Never ends by itself. */
export async function sleep(a: Resident): Promise<void> {
  void a.eyes([0.08, 0.08], 1);
  void a.move(a.body, [pose(0, 1, 0, 1.02, 0.97), pose(0, 0, 0, 0.99, 1.02)], {
    duration: 1900,
    iterations: Infinity,
    direction: "alternate",
    easing: "ease-in-out",
  });
  for (;;) {
    await a.wait(between(1500, 2600));
    await a.effect(
      DRAWINGS.snore,
      [
        { ...pose(a.x + 64, a.y + 16, -8, 0.4), opacity: 0 },
        pose(a.x + 72, a.y - 2, 8, 0.6),
        pose(a.x + 66, a.y - 20, -6, 0.8),
        pose(a.x + 74, a.y - 36, 6, 0.9),
      ],
      2300,
    );
  }
}

export async function wakeUp(a: Resident): Promise<void> {
  void a.eyes([0.08, 1.4, 1.4, 0.3, 1], 1500);
  await a.move(
    a.body,
    [
      { ...pose(), easing: EASE_OUT },
      { ...pose(0, -54, 8, 0.92, 1.1), offset: 0.28, easing: FALL },
      { ...pose(0, 0, 0, 1.2, 0.76), offset: 0.55 },
      { ...pose(0, 0, 0, 0.96, 1.05), offset: 0.75 },
      pose(),
    ],
    820,
  );
  await a.look(
    [
      [0, 0],
      [-4, 0],
      [4, 0],
      [0, 0],
    ],
    800,
  );
}

/** Someone turned the lamp off: looks for it in the dark, then jumps to turn it on. */
export async function findTheLamp(a: Resident, turnOn: () => void): Promise<void> {
  void a.eyes([1, 1.3, 1.3, 1], 1400);
  await a.look(
    [
      [0, 0],
      [-5, 0],
      [5, 0],
      [-5, -3],
      [4, -4],
    ],
    1900,
  );
  // Interrupted before it gets there, the lamp stays off.
  void a.wait(330).then(turnOn, () => {});
  await a.hop(40, 620);
}

export async function dance(a: Resident, place: number): Promise<void> {
  await a.wait(place * 90);
  for (const side of [-1, 1]) {
    await a.move(
      a.body,
      [
        pose(),
        { ...pose(0, 0, 0, 1.1, 0.84), offset: 0.15, easing: EASE_OUT },
        { ...pose(0, -42, 12 * side, 0.94, 1.08), offset: 0.5, easing: FALL },
        { ...pose(0, 0, 0, 1.12, 0.84), offset: 0.85 },
        pose(),
      ],
      760,
    );
  }
  void a.eyes([1, 0.3, 0.3, 1], 3800);
  await a.move(
    a.body,
    [pose(-6, 0, -9, 1.04, 0.94), pose(0, -12, 0, 0.97, 1.05), pose(6, 0, 9, 1.04, 0.94)],
    { duration: 600, iterations: 7, direction: "alternate" },
  );
}
