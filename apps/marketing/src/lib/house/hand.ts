// The hand a bot works with. It comes out from behind its side, does one thing, and goes back in.
// Nothing changes shape: one drawing fades out while the next fades in, the tip on the same point.
import { EASE_IN_OUT, type Frames, type Timing, pose } from "./engine";
import type { Resident } from "./resident";

const SHAPES = ["point", "open", "fist", "draw", "think", "type1"] as const;
export type HandShape = (typeof SHAPES)[number];
/** A point of the room, in units of the drawing. */
export type Spot = readonly [x: number, y: number];

/** Which finger goes down, letter after letter. Same order as the cursors of the app. */
const FINGERS = [1, 0, 2, 1, 2, 0] as const;
const LETTER_MS = 130;
const THOUGHT_MS = 1200;

/** Every gesture returns the promise of its animation, which the engine already handles: an act may
 *  leave a gesture running beside it, and be cut at any time. */
export class Hand {
  private at: Spot;
  /** The act this hand belongs to. */
  private readonly turn: number;

  private constructor(
    private readonly a: Resident,
    private shape: HandShape,
    /** In degrees. In the narrow attic of the phone, the hand comes from below. */
    private readonly lean: number,
  ) {
    this.turn = a.turn;
    this.at = this.side;
  }

  /** Brings the hand out, in `shape`, to a point of the room. */
  static async out(a: Resident, shape: HandShape, to: Spot, lean = 0): Promise<Hand> {
    const hand = new Hand(a, shape, lean);
    for (const other of SHAPES) {
      const opacity = other === shape ? 1 : 0;
      if (a.parts[`hand-${other}`]) void hand.move(`hand-${other}`, [{ opacity }, { opacity }], 1);
    }
    void hand.move("hand", [{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "linear" });
    const from = hand.pose(hand.side, 0.5);
    hand.at = to;
    await hand.move("hand", [from, hand.pose(to)], { duration: 460, easing: EASE_IN_OUT });
    return hand;
  }

  /** Behind the side of the body that faces the object. */
  private get side(): Spot {
    return [this.a.x + (this.a.faces === "right" ? 82 : 18), this.a.y + 48];
  }

  /** Nothing moves once another act has taken over, so a hand never shows up on its own. */
  private move(part: string, frames: Frames, timing: Timing): Promise<Animation> {
    this.a.assertTurn(this.turn);
    return this.a.move(part, frames, timing);
  }

  private pose([x, y]: Spot, scale = 1, angle = 0): Keyframe {
    return pose(x - this.a.x, y - this.a.y, this.lean + angle, scale);
  }

  go(to: Spot, timing: Timing = 420): Promise<Animation> {
    const from = this.pose(this.at);
    this.at = to;
    const options = typeof timing === "number" ? { duration: timing } : timing;
    return this.move("hand", [from, this.pose(to)], { easing: EASE_IN_OUT, ...options });
  }

  /** Through several points in one gesture, as a throw. */
  follow(path: readonly [Spot, ...Spot[]], timing: Timing): Promise<Animation> {
    this.at = path.at(-1)!;
    const poses = path.map((spot) => this.pose(spot));
    return this.move("hand", poses, timing);
  }

  become(shape: HandShape, duration = 120): Promise<Animation> {
    const before = this.shape;
    this.shape = shape;
    const fade = { duration, easing: "linear" };
    void this.move(`hand-${shape}`, [{ opacity: 0 }, { opacity: 1 }], fade);
    // The old one leaves once the new one is there: the hand is never see-through.
    return this.move(`hand-${before}`, [{ opacity: 1 }, { opacity: 1 }, { opacity: 0 }], fade);
  }

  /** Presses on what it points at. */
  tap(): Promise<Animation> {
    const pressed = { ...this.pose(this.at, 0.88), offset: 0.45 };
    return this.move("hand", [this.pose(this.at), pressed, this.pose(this.at)], 220);
  }

  /** "No", with one finger. */
  refuse(): Promise<Animation> {
    const swing = [0, -14, 10, -14, 10, 0].map((angle) => this.pose(this.at, 1, angle));
    return this.move("hand", swing, 900);
  }

  /** One finger after the other. */
  type(letters: number): Promise<Animation> {
    const duration = letters * LETTER_MS;
    const beats = Array.from({ length: letters }, (_, letter) => FINGERS[letter % FINGERS.length]!);
    for (const finger of [0, 1, 2] as const) {
      const presses = [...beats, 1].map((down) => ({
        opacity: down === finger ? 1 : 0,
        easing: "step-end",
      }));
      void this.move(`hand-type${finger}`, presses, duration);
    }
    const [x, y] = this.at;
    const taps = Array.from({ length: letters * 2 + 1 }, (_, beat) =>
      this.pose([x, y + (beat % 2 ? 1.6 : 0)]),
    );
    return this.move("hand", taps, duration);
  }

  /** Three dots, one after the other. */
  think(rounds: number): Promise<Animation> {
    const light = (dot: number) =>
      this.move(
        `thought${dot}`,
        [
          { opacity: 0.3 },
          { opacity: 1, offset: 0.3 },
          { opacity: 0.3, offset: 0.6 },
          { opacity: 0.3 },
        ],
        { duration: THOUGHT_MS, delay: dot * 180, iterations: rounds },
      );
    void light(0);
    void light(1);
    return light(2);
  }

  away(): Promise<Animation> {
    const from = this.pose(this.at);
    void this.move("hand", [{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], {
      duration: 360,
      easing: "linear",
    });
    return this.move("hand", [from, this.pose(this.side, 0.5)], {
      duration: 360,
      easing: EASE_IN_OUT,
    });
  }
}
