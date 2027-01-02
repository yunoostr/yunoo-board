import {
  Actor,
  EASE_IN_OUT,
  EASE_OUT,
  FALL,
  between,
  ignoreInterruption,
  pick,
  pose,
} from "./engine";
import type { Household } from "./household";
import type { Resident, ResidentName } from "./resident";

interface Plan {
  /** Top of the cable. */
  cable: number;
  /** Where the folder waits before its first trip. */
  start: number;
  /** Position of the folder inside the cabin. */
  cabin: readonly [number, number];
  /** Floor of each inhabitant, and the top of its head. */
  stops: Partial<Record<ResidentName, { floor: number; head: readonly [number, number] }>>;
}

const DESKTOP: Plan = {
  cable: 146,
  start: 468,
  cabin: [330, 9],
  stops: {
    marin: { floor: 292, head: [250, 281] },
    nour: { floor: 292, head: [442, 256] },
    felix: { floor: 468, head: [250, 451] },
    paul: { floor: 468, head: [442, 453] },
    colette: { floor: 644, head: [250, 621] },
    zoe: { floor: 644, head: [442, 605] },
  },
};

const PHONE: Plan = {
  cable: 170,
  start: 428,
  cabin: [323.5, 8],
  stops: {
    felix: { floor: 252, head: [246, 233] },
    nour: { floor: 428, head: [94, 390] },
    marin: { floor: 604, head: [246, 591] },
    colette: { floor: 780, head: [246, 755] },
  },
};

interface Trip extends KeyframeAnimationOptions {
  duration: number;
  /** Heights to go through on the way. */
  via?: number[];
}

/** The lift, and the folder it carries from one head to another. */
export class Lift extends Actor {
  private readonly cabin: SVGElement;
  private readonly cable: HTMLElement;
  private readonly folder: SVGElement;
  private height = 0;
  private holder: Resident | null = null;
  /** Who the folder is for, during a trip. */
  private heading: Resident | null = null;
  private previous: ResidentName | undefined;
  private lastRide: (() => Promise<void>) | undefined;
  private riddenAt = -Infinity;
  private plan = DESKTOP;

  constructor(private readonly house: Household) {
    super(house.inside);
    this.cabin = house.inside.querySelector(".lift-cabin")!;
    this.cable = house.inside.querySelector(".lift-cable")!;
    this.folder = house.inside.querySelector(".lift-folder")!;
  }

  reset(): void {
    this.stop();
    this.takeFolderBack();
    this.plan = this.house.isPhone() ? PHONE : DESKTOP;
    this.height = this.plan.start;
    this.place();
  }

  /** The folder is in the cabin again, without a trip. */
  takeFolderBack(): void {
    if (this.holder) this.holder.folder.style.opacity = "";
    this.holder = null;
    this.folder.style.opacity = "";
  }

  /** Someone goes out: nothing is delivered there, and the folder on its head flies back. */
  skip(resident: Resident): void {
    if (this.holder !== resident && this.heading !== resident) return;
    this.house.turns.release(this);
    void this.play(
      async () => {
        if (this.holder) await this.handBack(this.holder);
      },
      () => void this.serve(),
    );
  }

  /** Delivers the folder from one inhabitant to the next, for ever. */
  async serve(firstWait = between(1200, 2600)): Promise<void> {
    const { house } = this;
    if (house.isStill() || house.party) return;
    this.turn++;
    // Ends what it was doing: at its own end, `juggle` would stop these deliveries.
    void this.rest();
    try {
      await this.wait(firstWait);
      for (;;) {
        // At night it does not disturb those who sleep.
        const awake = [...house.residents.values()].filter(
          ({ name, asleep, away }) =>
            this.plan.stops[name] && !asleep && !away && name !== this.previous,
        );
        const next = pick(awake);
        if (!next || this.holder?.asleep) {
          await this.wait(1500);
          continue;
        }
        this.heading = next;
        await house.turns.take(this);
        if (this.holder) {
          await this.goTo(this.holder);
          await this.handBack(this.holder);
          await this.settle();
          await this.wait(280);
        }
        this.previous = next.name;
        await this.goTo(next);
        await this.wait(260);
        await this.handOver(next);
        this.heading = null;
        house.turns.release(this);
        await this.wait(between(8400, 16_000));
      }
    } catch (error) {
      house.turns.release(this);
      if (!(error instanceof Error)) throw error;
      ignoreInterruption(error);
    }
  }

  /** A click on the shaft. */
  ride(): void {
    if (this.house.isStill()) {
      this.height = pick(this.floors(), this.height) ?? this.height;
      this.place();
      return;
    }
    if (this.house.party || performance.now() - this.riddenAt < 500) return;
    this.riddenAt = performance.now();
    this.heading = null;
    this.house.turns.release(this);
    // Cut while the folder was in the air: it goes back to the cabin.
    if (!this.holder) this.folder.style.opacity = "";
    this.lastRide = pick([this.express, this.drop, this.toss], this.lastRide);
    void this.play(this.lastRide!, () => {
      this.riddenAt = -Infinity;
      void this.serve();
    });
  }

  /** Part of the party: the folder jumps in the cabin. */
  juggle(): void {
    this.heading = null;
    this.takeFolderBack();
    void this.play(async () => {
      for (let i = 0; i < 3; i++) await this.throwFolder(900);
    });
  }

  /** Hits the roof, and the whole house feels it. */
  private readonly express = async () => {
    const top = Math.min(...this.floors());
    await this.travel(top - 62, { duration: 420, easing: "cubic-bezier(.6,0,.9,.5)" });
    this.shakeHouse();
    await this.travel(top, { duration: 900, via: [top + 24, top - 12] });
  };

  /** Falls, and bounces at the end of the cable. */
  private readonly drop = async () => {
    const bottom = Math.max(...this.floors());
    await this.travel(this.height, { duration: 260, via: [this.height - 10] });
    await this.travel(bottom, { duration: 420, easing: FALL });
    this.shakeHouse();
    await this.travel(bottom, {
      duration: 900,
      via: [bottom - 60, bottom, bottom - 24, bottom, bottom - 8],
    });
  };

  /** Throws the folder up and catches it. */
  private readonly toss = async () => {
    if (this.holder) {
      await this.goTo(this.holder);
      await this.handBack(this.holder);
    }
    await this.travel(this.height, { duration: 300, via: [this.height + 10] });
    await this.throwFolder(760);
    await this.settle();
  };

  private floors(): number[] {
    return Object.values(this.plan.stops).map(({ floor }) => floor);
  }

  private cableTo(height: number): Keyframe {
    return { transform: `scaleY(${((height - this.plan.cable) / 100).toFixed(4)})` };
  }

  /** Written at once: a trip cut on the way ends where it was going. */
  private place() {
    const { transform } = pose(0, this.height);
    this.cabin.style.transform = this.folder.style.transform = String(transform);
    this.cable.style.transform = String(this.cableTo(this.height).transform);
  }

  private travel(to: number, { via = [], easing = "ease-in-out", ...options }: Trip) {
    const heights = [this.height, ...via, to];
    this.height = to;
    this.place();
    const timing = { ...options, easing, fill: "none" } as const;
    const up = heights.map((height) => pose(0, height));
    void this.move(this.folder, up, timing);
    void this.move(
      this.cable,
      heights.map((height) => this.cableTo(height)),
      timing,
    );
    return this.move(this.cabin, up, timing);
  }

  private async goTo({ name }: Resident) {
    const floor = this.plan.stops[name]!.floor;
    if (floor === this.height) return;
    const duration = 480 + Math.abs(floor - this.height) * 2.1;
    await this.travel(floor, { duration, easing: EASE_IN_OUT });
    await this.settle();
  }

  private settle() {
    const via = [this.height + 3, this.height - 1];
    return this.travel(this.height, { duration: 240, via, easing: "ease-out" });
  }

  private throwFolder(duration: number) {
    return this.move(
      this.folder,
      [
        pose(0, this.height),
        { ...pose(0, this.height - 96, 200), easing: FALL },
        pose(0, this.height, 360),
      ],
      { duration, easing: "ease-out", fill: "none" },
    );
  }

  /** Cabin, top of the jump, head. */
  private folderPath({ name }: Resident, lean: number) {
    const [headX, headY] = this.plan.stops[name]!.head;
    const x = headX - 16 - this.plan.cabin[0];
    const y = headY - 20 - this.plan.cabin[1];
    const top = Math.min(y, this.height) - 16;
    return [pose(0, this.height), pose(x * 0.5, top + 8, lean), pose(x, y)] as const;
  }

  private async handOver(to: Resident) {
    const [cabin, top, head] = this.folderPath(to, 20);
    await this.move(this.folder, [cabin, { ...top, easing: "ease-in" }, head], {
      duration: 460,
      easing: "ease-out",
      fill: "none",
    });
    this.folder.style.opacity = "0";
    to.folder.style.opacity = "1";
    this.holder = to;
    to.bounce([pose(0, 0, 0, 1.12, 0.84), pose(0, 0, 0, 0.97, 1.04), pose()], 360);
  }

  private async handBack(from: Resident) {
    const [cabin, top, head] = this.folderPath(from, -20);
    this.takeFolderBack();
    from.bounce([pose(0, 0, 0, 1.1, 0.86), pose(0, -8, 0, 0.96, 1.05), pose()], 380);
    await this.move(this.folder, [head, { ...top, easing: "ease-in" }, cabin], {
      duration: 460,
      easing: "ease-out",
      fill: "none",
    });
  }

  private shakeHouse() {
    for (const resident of this.house.residents.values()) {
      if (this.house.turns.isHeldBy(resident)) continue;
      resident.bounce([pose(), pose(0, -9, 0, 0.98, 1.03), pose()], {
        duration: 260,
        easing: EASE_OUT,
      });
    }
  }
}
