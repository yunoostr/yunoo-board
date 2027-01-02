import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { Actor } from "./engine";
import { drawn, stubAnimations } from "./fakeAnimations";
import { type Household, Turns } from "./household";
import { Lift } from "./lift";
import type { Resident, ResidentName } from "./resident";

function houseWithFelix() {
  const parts = new Map<string, ReturnType<typeof drawn>>();
  const inside = {
    querySelectorAll: () => [],
    querySelector: (name: string) => {
      if (!parts.has(name)) parts.set(name, drawn());
      return parts.get(name);
    },
  };
  const felix = { name: "felix", asleep: false, folder: drawn(), bounce: () => {} };
  const house: Household = {
    inside: inside as never,
    residents: new Map<ResidentName, Resident>([["felix", felix as never]]),
    turns: new Turns(),
    isPhone: () => false,
    isStill: () => false,
    night: false,
    party: false,
    live: async () => {},
  };
  return house;
}

beforeEach(() => {
  vi.useFakeTimers();
  stubAnimations();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Lift", () => {
  it("delivers again when the party is cut short", async () => {
    const house = houseWithFelix();
    const taken: Actor[] = [];
    const take = house.turns.take.bind(house.turns);
    house.turns.take = (actor) => {
      taken.push(actor);
      return take(actor);
    };
    const lift = new Lift(house);
    lift.reset();

    lift.juggle();
    await vi.advanceTimersByTimeAsync(1000);
    void lift.serve(2600);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(taken).toEqual([lift]);
  });

  it("delivers nothing to someone who is out, until they are back", async () => {
    const house = houseWithFelix();
    const felix = house.residents.get("felix")!;
    const taken: Actor[] = [];
    const take = house.turns.take.bind(house.turns);
    house.turns.take = (actor) => {
      taken.push(actor);
      return take(actor);
    };
    const lift = new Lift(house);
    lift.reset();

    felix.away = true;
    void lift.serve(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(taken).toEqual([]);

    felix.away = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(taken).toEqual([lift]);
  });

  it("gives its turn back when the person it was going to leaves", async () => {
    const house = houseWithFelix();
    const felix = house.residents.get("felix")!;
    const lift = new Lift(house);
    lift.reset();
    void lift.serve(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(house.turns.isHeldBy(lift)).toBe(true);

    felix.away = true;
    lift.skip(felix);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(house.turns.isHeldBy(lift)).toBe(false);
  });
});
