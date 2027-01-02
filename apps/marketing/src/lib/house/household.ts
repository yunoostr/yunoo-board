import { type Actor, between } from "./engine";
import type { Resident, ResidentName } from "./resident";

/** Quiet time between two gestures, in milliseconds: 2.2 s, and the time a hand that was cut takes to
 *  fade. */
const SILENCE = 2300;

/** One thing moves at a time, lift and smoke included, so the title stays easy to read. */
export class Turns {
  private holder: Actor | null = null;
  private freeAt = 0;

  async take(actor: Actor): Promise<void> {
    const { turn } = actor;
    while (this.holder || performance.now() < this.freeAt) {
      await actor.wait(between(200, 520));
      actor.assertTurn(turn);
    }
    this.holder = actor;
  }

  release(actor: Actor): void {
    if (this.holder !== actor) return;
    this.holder = null;
    this.freeAt = performance.now() + SILENCE;
  }

  /** Whoever was at work stops. The quiet time after it still counts. */
  clear(): void {
    if (this.holder) this.release(this.holder);
  }

  isHeldBy(actor: Actor): boolean {
    return this.holder === actor;
  }
}

/** What the lift, the chimney and the inhabitants share. */
export interface Household {
  readonly inside: HTMLElement;
  readonly residents: ReadonlyMap<ResidentName, Resident>;
  readonly turns: Turns;
  readonly isPhone: () => boolean;
  /** The visitor asked for reduced motion. */
  readonly isStill: () => boolean;
  night: boolean;
  party: boolean;
  /** Back to everyday life, after a reaction. */
  live: (resident: Resident) => Promise<void>;
}
