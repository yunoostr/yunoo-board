import { Actor, EASE_OUT, FALL, between, ignoreInterruption, pick, pose } from "./engine";
import type { Household } from "./household";
import { DRAWINGS } from "./resident";

/** Smokes now and then. Every fifth click, Ines comes out of it. */
export class Chimney extends Actor {
  private readonly stack: HTMLButtonElement;
  private readonly sweep: SVGElement;
  private clicks = 0;
  private clickedAt = -Infinity;
  private isSweeping = false;
  private lastPuff: (() => Promise<void>) | undefined;

  constructor(
    root: HTMLElement,
    private readonly house: Household,
  ) {
    super(root, [...root.querySelectorAll<HTMLElement>(".effect")]);
    this.stack = root.querySelector(".chimney-stack")!;
    this.sweep = root.querySelector(".sweep")!;
  }

  reset(): void {
    this.stop();
    this.isSweeping = false;
  }

  async smoke(): Promise<void> {
    const { turns } = this.house;
    const turn = ++this.turn;
    try {
      for (;;) {
        await this.wait(between(5000, 9000));
        await turns.take(this);
        await this.puff(between(2, 16));
        turns.release(this);
      }
    } catch (error) {
      if (turn === this.turn) turns.release(this);
      if (!(error instanceof Error)) throw error;
      ignoreInterruption(error);
    }
  }

  click(): void {
    const { house } = this;
    if (house.isStill() || house.party || this.isSweeping) return;
    if (performance.now() - this.clickedAt < 380) return;
    this.clickedAt = performance.now();
    house.turns.release(this);
    this.isSweeping = ++this.clicks % 5 === 0;
    const act = this.isSweeping
      ? this.sweepOut
      : (this.lastPuff = pick([this.smallPuffs, this.rings, this.bigPuff], this.lastPuff)!);
    void this.play(act, () => {
      this.isSweeping = false;
      void this.smoke();
    });
  }

  private puff(drift: number, drawing = DRAWINGS.smoke, size = 1) {
    return this.effect(
      drawing,
      [
        { ...pose(drift * 0.2, -2, 0, 0.5 * size), opacity: 0 },
        { ...pose(drift * 0.4, -12, 0, 0.8 * size), opacity: 0.95, offset: 0.2 },
        { ...pose(drift, -34, 0, 1.5 * size), opacity: 0.8, offset: 0.65 },
        pose(drift * 1.6, -56, 0, 2 * size),
      ],
      { duration: 1900, easing: "ease-out" },
    );
  }

  private squeeze() {
    return this.move(
      this.stack,
      [pose(), pose(0, 0, 0, 1.14, 0.9), pose(0, 0, 0, 0.94, 1.05), pose()],
      420,
    );
  }

  private readonly smallPuffs = async () => {
    void this.squeeze();
    for (let i = 0; i < 4; i++) {
      void this.puff(-14 + i * 9);
      await this.wait(150);
    }
    await this.wait(1700);
  };

  private readonly rings = async () => {
    void this.squeeze();
    for (let i = 0; i < 3; i++) {
      void this.puff(6 + i * 3, DRAWINGS.smokeRing, 0.9);
      await this.wait(330);
    }
    await this.wait(1800);
  };

  private readonly bigPuff = async () => {
    void this.squeeze();
    await this.puff(6, DRAWINGS.smoke, 1.7);
  };

  /** Ines leaves the attic, shows up in the chimney covered in soot, and drops back in. */
  private readonly sweepOut = async () => {
    const ines = this.house.residents.get("ines")!;
    this.house.turns.release(ines);
    ines.reactingSince = performance.now() + 4200;
    void ines.play(
      async () => {
        await ines.move(
          ines.body,
          [
            pose(),
            { ...pose(0, 0, 0, 1.1, 0.8), easing: EASE_OUT },
            { ...pose(70, -60, 30, 0.5), opacity: 0 },
          ],
          460,
        );
        await ines.wait(3900);
        await ines.move(
          ines.body,
          [
            { ...pose(0, -90), opacity: 1, easing: FALL },
            { ...pose(0, 0, 0, 1.16, 0.8), opacity: 1 },
            { ...pose(), opacity: 1 },
          ],
          520,
        );
      },
      () => {
        ines.reactingSince = 0;
        void this.house.live(ines);
      },
    );
    await this.squeeze();
    await this.squeeze();
    await this.slide(66, 10, { duration: 380 });
    await this.move(
      this.sweep,
      { "--look-x": ["0", "-5", "-5", "5", "5", "0"] },
      { duration: 1500, easing: "ease-in-out" },
    );
    await this.move(this.sweep, { "--eye": ["1", "0.08", "1", "0.08", "1"] }, 520);
    for (const drift of [-16, 4, 20]) void this.puff(drift, DRAWINGS.smoke, 1.2);
    await this.squeeze();
    await this.slide(10, 66, { duration: 260, easing: FALL });
    await this.wait(1400);
  };

  private slide(from: number, to: number, timing: KeyframeAnimationOptions) {
    const frames = [from, to].map((y) => ({ ...pose(0, y), opacity: 1 }));
    return this.move(this.sweep, frames, timing);
  }
}
