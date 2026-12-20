import { describe, expect, it } from "@effect/vitest";

import messages from "./translations/fr.json";

const TUTOIEMENT = /(?<![\p{L}’'-])(?:(?:tu|toi|ton|ta|tes)(?![\p{L}-])|t’)/giu;

function strings(value: object | string | number | undefined): ReadonlyArray<string> {
  if (typeof value === "string") return [value];
  if (typeof value !== "object") return [];
  return Object.values(value).flatMap(strings);
}

describe("French catalog", () => {
  it("addresses the user with vous, never tu", () => {
    const offenders = strings(messages).filter((text) => text.search(TUTOIEMENT) !== -1);
    expect(offenders).toEqual([]);
  });

  it("flags a tutoiement", () => {
    expect("Ton téléphone".search(TUTOIEMENT)).toBe(0);
    expect("Rien ne t’attend".search(TUTOIEMENT)).toBeGreaterThan(-1);
    expect("Votre téléphone, la sta".search(TUTOIEMENT)).toBe(-1);
  });
});
