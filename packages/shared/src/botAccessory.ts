import type { YunooAccessory } from "@yunoo/contracts";

// First match wins, so "Backend developer" lands on hardhat before the generic "developer".
const RULES: ReadonlyArray<readonly [RegExp, YunooAccessory]> = [
  [/design/, "beret"],
  [/review/, "glasses"],
  [/back-?end|server|infra|devops/, "hardhat"],
  [/develop|engineer|front-?end|web/, "headphones"],
  [/lead|manager/, "glasses"],
];

/** The accessory a role calls for, or undefined when no rule knows the role. */
export function matchAccessory(role: string): YunooAccessory | undefined {
  const text = role.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return RULES.find(([pattern]) => pattern.test(text))?.[1];
}

/** Proposes a bot's accessory from its role; it is only used when a bot is created. */
export function suggestAccessory(role: string): YunooAccessory {
  return matchAccessory(role) ?? "glasses";
}
