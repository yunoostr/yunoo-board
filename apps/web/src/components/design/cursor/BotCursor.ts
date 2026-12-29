import type { DesignPoint } from "../designView";
import {
  between,
  detailsAt,
  eased,
  GRIP_MS,
  LEAN,
  MORPH_MS,
  outlineBetween,
  outlinePath,
  pointBetween,
  sprung,
  STROKE_MS,
  TRAVEL_MS,
  typedAt,
  typingMs,
  untwisted,
} from "./handMotion";
import { handTransform } from "./HandDrawing";
import {
  type Hand,
  HAND_AT_REST,
  type HandOutline,
  type HandPoint,
  HAND_SCALE,
  HANDS,
} from "./hands";

/** Where a gesture is made, on the page. */
export interface CursorSpot {
  /** Where a stroke begins; it ends at `at`. */
  readonly from?: DesignPoint;
  readonly at: DesignPoint;
  /** Pixels between that point and the hand's tip, so a caret does not hide the last letter. */
  readonly aside?: number;
  /** How many letters are typed. */
  readonly letters?: number;
}

interface Step {
  readonly ms: number;
  /** Called once, right before the first `run`: what it starts from is known only then. */
  readonly begin?: () => void;
  /** From 0 to 1, and always once with 1. */
  readonly run: (t: number) => void;
}

/** Without a new gesture for this long, the bot thinks. */
const THINKS_AFTER_MS = 1200;
/** What a gesture takes at its usual speed. */
const GESTURE_MS = TRAVEL_MS + MORPH_MS;
/** A hand in more of a hurry than this goes straight to its next gesture, without pointing first. */
const HURRIED = 0.6;
const FASTEST = 0.15;
/** A path rises by this share of its length, and by no more than so many pixels. */
const ARC = 0.08;
const HIGHEST_ARC = 26;
const MOST_LETTERS = 14;
const THOUGHT_MS = 1200;

/** One clock for all hands, which stops with the last movement. */
const moving = new Set<BotCursor>();
let frame: number | null = null;
const tick = (now: number) => {
  for (const cursor of moving) if (!cursor.step(now)) moving.delete(cursor);
  frame = moving.size === 0 ? null : requestAnimationFrame(tick);
};
const startMoving = (cursor: BotCursor) => {
  moving.add(cursor);
  frame ??= requestAnimationFrame(tick);
};

/** Moves one bot's hand. React draws it once, then only this changes it. */
export class BotCursor {
  private readonly pose: SVGGElement;
  private readonly shapes: ReadonlyArray<SVGPathElement>;
  private readonly details: ReadonlyArray<SVGGElement>;
  private readonly keys: ReadonlyArray<SVGGElement>;
  private readonly thoughts: ReadonlyArray<SVGCircleElement>;
  private readonly label: HTMLElement;

  private hand: Hand = "point";
  private outline: HandOutline = HANDS.point.outline;
  private tip: HandPoint = HANDS.point.tip;
  private name: HandPoint = HANDS.point.label;
  /** Whose folds, pen or keyboard are drawn, and how far they are faded. */
  private detail: { readonly hand: Hand; readonly opacity: number } = { hand: "point", opacity: 1 };
  private at: DesignPoint = { x: 0, y: 0 };
  private aside = 0;
  /** How far above its straight path the hand is, as a share of the arc of a path this long. */
  private rise = { length: 0, share: 0 };

  private spot: CursorSpot | null = null;
  private steps: Array<Step> = [];
  private begunAt: number | null = null;
  private shownAt = 0;
  private thinking: ReturnType<typeof setTimeout> | null = null;
  private dots: ReadonlyArray<Animation> = [];

  constructor(
    private readonly root: HTMLElement,
    /** The person asked for less motion: every hand is still, and changes at once. */
    private readonly isStill: boolean,
  ) {
    const all = <Part extends Element>(selector: string) =>
      Array.from(root.querySelectorAll<Part>(selector));
    this.pose = all<SVGGElement>("[data-hand-pose]")[0]!;
    this.shapes = all("[data-hand-shape]");
    this.details = all("[data-hand]");
    this.keys = all("[data-hand-key]");
    this.thoughts = all("[data-hand-thought]");
    this.label = all<HTMLElement>("[data-hand-label]")[0]!;
  }

  /** The bot made a gesture. `spot` is null when the element has no place of its own, as a page. */
  show(hand: Hand, spot: CursorSpot | null, isSameElement: boolean) {
    const isFirst = this.spot === null;
    const target = spot ?? this.spot;
    if (target === null) return;
    this.spot = target;
    this.root.hidden = false;
    if (isFirst) {
      this.stand(target.from ?? target.at, target.from === undefined ? target.aside : 0);
      this.place();
    }
    const now = performance.now();
    // Late, it goes as fast as the gestures come, straight to the last one.
    const isLate = this.steps.length > 0;
    const pace = isLate ? Math.max(FASTEST, Math.min(1, (now - this.shownAt) / GESTURE_MS)) : 1;
    this.shownAt = now;
    if (this.isStill) {
      this.settle(hand);
      this.thinkLater();
      return;
    }
    this.play(this.stepsTo(hand, { isFirst, isHurried: pace < HURRIED, isSameElement }), pace);
  }

  /** The element moved under the hand, without a gesture of this bot. */
  follow(spot: CursorSpot) {
    this.spot = spot;
    // On its way, it reads the place at each step.
    if (this.steps.length > 0) return;
    this.stand(spot.at, spot.aside);
    this.place();
  }

  dispose() {
    moving.delete(this);
    this.steps = [];
    if (this.thinking !== null) clearTimeout(this.thinking);
    this.stopDots();
  }

  /** False once there is nothing left to do. */
  step(now: number): boolean {
    this.begunAt ??= now;
    for (let step = this.steps[0]; step !== undefined; step = this.steps[0]) {
      const passed = now - this.begunAt;
      if (passed < step.ms) {
        step.run(passed / step.ms);
        return true;
      }
      // After a while in a hidden window, all that is due ends at once.
      step.run(1);
      this.begunAt += step.ms;
      this.steps.shift();
      this.steps[0]?.begin?.();
    }
    if (this.hand === "think") this.startDots();
    else this.thinkLater();
    return false;
  }

  private play(steps: ReadonlyArray<Step>, pace: number) {
    if (this.thinking !== null) clearTimeout(this.thinking);
    this.thinking = null;
    this.stopDots();
    this.steps = steps.map((step) => ({ ...step, ms: step.ms * pace }));
    this.begunAt = null;
    this.steps[0]?.begin?.();
    startMoving(this);
  }

  private thinkLater() {
    if (this.thinking !== null) clearTimeout(this.thinking);
    this.thinking = setTimeout(() => {
      this.thinking = null;
      if (this.isStill) this.settle("think");
      else this.play([this.changeTo("think")], 1);
    }, THINKS_AFTER_MS);
  }

  private stepsTo(
    hand: Hand,
    how: {
      readonly isFirst: boolean;
      readonly isHurried: boolean;
      readonly isSameElement: boolean;
    },
  ): ReadonlyArray<Step> {
    const work = this.workOf(hand);
    if (how.isFirst) return [this.changeTo(hand, 0), ...work];
    const start = this.spot?.from ?? this.spot?.at ?? this.at;
    if (start.x === this.at.x && start.y === this.at.y) return [this.changeTo(hand), ...work];
    if (how.isHurried) return [this.travel(this.changeTo(hand)), ...work];
    const letGo = this.changeTo("grab", GRIP_MS);
    if (hand === "move" && how.isSameElement) {
      const isHeld = this.hand === "grab" || this.hand === "move";
      const take = this.changeTo("grab", isHeld ? GRIP_MS : MORPH_MS);
      return [take, this.changeTo("move", GRIP_MS), this.travel(), letGo];
    }
    const travel = this.travel(this.changeTo("point"));
    if (hand === "point") return [travel];
    return hand === "move"
      ? [travel, this.changeTo("grab"), this.changeTo("move", GRIP_MS), pause(400), letGo]
      : [travel, this.changeTo(hand), ...work];
  }

  /** What the hand does once it is there. */
  private workOf(hand: Hand): ReadonlyArray<Step> {
    if (hand === "write") {
      const letters = Math.min(MOST_LETTERS, Math.max(1, this.spot?.letters ?? 1));
      const ms = typingMs(letters);
      return [
        {
          ms,
          run: (t) => {
            const { outline, key } = typedAt(t * ms, letters);
            this.outline = outline;
            this.press(key);
            this.draw();
          },
        },
      ];
    }
    if (hand !== "draw" || this.spot?.from === undefined) return [];
    return [
      {
        ms: STROKE_MS,
        run: (t) => {
          const { from, at } = this.spot ?? {};
          if (at === undefined) return;
          const start = from ?? at;
          this.stand(pointOnWay(start, at, eased(t)));
          const slope = Math.atan2(at.y - start.y, Math.abs(at.x - start.x));
          this.place();
          this.draw(LEAN * Math.sin(slope) * Math.sin(Math.PI * t));
        },
      },
    ];
  }

  /** To where the element is now, even when it moves meanwhile. */
  private travel(meanwhile?: Step): Step {
    let from = this.at;
    let fromAside = this.aside;
    let before = this.rise;
    return {
      ms: TRAVEL_MS,
      begin: () => {
        from = this.at;
        fromAside = this.aside;
        before = this.rise;
        meanwhile?.begin?.();
      },
      run: (t) => {
        const goal = this.spot?.from ?? this.spot?.at ?? this.at;
        const aside = this.spot?.from === undefined ? (this.spot?.aside ?? 0) : 0;
        const along = eased(t);
        this.stand(pointOnWay(from, goal, along), between(fromAside, aside, along));
        const length = Math.hypot(goal.x - from.x, goal.y - from.y);
        // Turned back halfway, it comes down from the arc it was on.
        this.rise = t < 1 ? { length, share: Math.sin(Math.PI * along) } : NO_RISE;
        this.place({ length: before.length, share: before.share * (1 - along) });
        if (meanwhile !== undefined) {
          meanwhile.run(meanwhile.ms === 0 ? 1 : Math.min(1, (t * TRAVEL_MS) / meanwhile.ms));
        }
      },
    };
  }

  /** The hand flows into another one, its tip on the same point all along. */
  private changeTo(hand: Hand, ms = MORPH_MS): Step {
    const goal = hand === "write" ? HAND_AT_REST : HANDS[hand].outline;
    const { tip, label } = HANDS[hand];
    let from = { outline: this.outline, tip: this.tip, name: this.name, detail: this.detail };
    let to = goal;
    return {
      ms,
      begin: () => {
        from = { outline: this.outline, tip: this.tip, name: this.name, detail: this.detail };
        to = untwisted(this.outline, this.tip, goal, tip);
        this.hand = hand;
        if (hand === "write") this.press(null);
      },
      run: (t) => {
        if (from.detail.hand !== hand) {
          const { next, opacity } = detailsAt(t);
          this.showDetail(
            next ? { hand, opacity } : { ...from.detail, opacity: from.detail.opacity * opacity },
          );
        } else if (from.detail.opacity < 1) {
          this.showDetail({ hand, opacity: between(from.detail.opacity, 1, t) });
        }
        const along = sprung(t);
        this.outline = t === 1 ? goal : outlineBetween(from.outline, to, along);
        this.tip = t === 1 ? tip : pointBetween(from.tip, tip, along);
        this.name = pointBetween(from.name, label, t);
        this.draw();
      },
    };
  }

  /** At its place at once, as a still drawing. */
  private settle(hand: Hand) {
    if (this.spot === null) return;
    this.stopDots();
    this.hand = hand;
    this.outline = HANDS[hand].outline;
    this.tip = HANDS[hand].tip;
    this.name = HANDS[hand].label;
    this.stand(this.spot.at, this.spot.aside);
    this.rise = NO_RISE;
    this.press(1);
    this.showDetail({ hand, opacity: 1 });
    this.draw();
    this.place();
    if (hand === "think") this.startDots();
  }

  private stand(at: DesignPoint, aside = 0) {
    this.at = at;
    this.aside = aside;
  }

  private showDetail(shown: BotCursor["detail"]) {
    for (const detail of this.details) {
      const isShown = detail.dataset.hand === shown.hand;
      detail.style.display = isShown ? "" : "none";
      if (isShown) detail.style.opacity = shown.opacity === 1 ? "" : String(shown.opacity);
    }
    this.detail = shown;
  }

  private press(finger: number | null) {
    for (const key of this.keys) {
      const isDown = finger !== null && key.dataset.handKey === String(finger);
      const [up, down] = key.children;
      up?.setAttribute("visibility", isDown ? "hidden" : "visible");
      down?.setAttribute("visibility", isDown ? "visible" : "hidden");
    }
  }

  private draw(lean = 0) {
    const path = outlinePath(this.outline);
    for (const shape of this.shapes) shape.setAttribute("d", path);
    this.pose.setAttribute("transform", handTransform(this.tip, lean));
    const x = (this.name[0] - this.tip[0]) * HAND_SCALE;
    const y = (this.name[1] - this.tip[1]) * HAND_SCALE;
    this.label.style.transform = `translate(${x}px, ${y}px)`;
  }

  /** In units of the page, so the canvas zooms without the hand: it only keeps its place. */
  private place(before = NO_RISE) {
    const height = [this.rise, before]
      .filter(({ share }) => share > 0)
      .map(
        ({ length, share }) =>
          ` - min(${HIGHEST_ARC}px, var(--design-zoom) * ${length * ARC}px) * ${share}`,
      )
      .join("");
    this.root.style.transform = `translate(calc(var(--design-zoom) * ${this.at.x}px + ${this.aside}px), calc(var(--design-zoom) * ${this.at.y}px${height}))`;
  }

  private startDots() {
    if (this.isStill || this.dots.length > 0) return;
    this.dots = this.thoughts.map((dot, index) =>
      dot.animate(
        [
          { opacity: 0.35 },
          { opacity: 1, offset: 0.3 },
          { opacity: 0.35, offset: 0.6 },
          { opacity: 0.35 },
        ],
        { duration: THOUGHT_MS, delay: index * 180, iterations: Infinity, fill: "backwards" },
      ),
    );
  }
  private stopDots() {
    for (const dot of this.dots) dot.cancel();
    this.dots = [];
  }
}

const NO_RISE = { length: 0, share: 0 };
const pause = (ms: number): Step => ({ ms, run: () => {} });
const pointOnWay = (from: DesignPoint, to: DesignPoint, t: number): DesignPoint => ({
  x: between(from.x, to.x, t),
  y: between(from.y, to.y, t),
});
