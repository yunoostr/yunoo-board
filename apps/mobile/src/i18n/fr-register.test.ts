import { describe, expect, it } from "@effect/vitest";

import messages from "./translations/fr.json";

const TUTOIEMENT = /(?<![\p{L}’'-])(?:(?:tu|toi|ton|ta|tes)(?![\p{L}-])|t’)/giu;

// Imperatives in the tu form, at the start of a sentence or after "puis" or "et". Third-person ones that describe a setting (Vérifie si, Démarre,
// Affiche, Utilise, Autorise, Donne) are fine.
const TU_IMPERATIVE =
  /(?<=^|[.!?:]\s+|\b(?:puis|et)\s+)(?:Réessaie|Mets|Essaie|Recompile|Vérifie-toi)(?![\p{L}])/giu;

function strings(value: object | string | number | undefined): ReadonlyArray<string> {
  if (typeof value === "string") return [value];
  if (typeof value !== "object") return [];
  return Object.values(value).flatMap(strings);
}

describe("French catalog", () => {
  it("addresses the user with vous, never tu", () => {
    const offenders = strings(messages).filter(
      (text) => text.search(TUTOIEMENT) !== -1 || text.search(TU_IMPERATIVE) !== -1,
    );
    expect(offenders).toEqual([]);
  });

  it("flags a tutoiement", () => {
    expect("Ton téléphone".search(TUTOIEMENT)).toBe(0);
    expect("Rien ne t’attend".search(TUTOIEMENT)).toBeGreaterThan(-1);
    expect("Réessaie une fois".search(TU_IMPERATIVE)).toBe(0);
    expect("Démarrez le serveur, puis réessaie.".search(TU_IMPERATIVE)).toBeGreaterThan(-1);
    expect("Elle réessaie d’elle-même".search(TU_IMPERATIVE)).toBe(-1);
    expect("Mets-le à jour et recompile-le".search(TU_IMPERATIVE)).toBe(0);
    expect("Essaie encore".search(TU_IMPERATIVE)).toBe(0);
    expect("Vérifie si le serveur démarre. Utilise la clé".search(TU_IMPERATIVE)).toBe(-1);
    expect("Votre téléphone, la sta".search(TUTOIEMENT)).toBe(-1);
  });
});
