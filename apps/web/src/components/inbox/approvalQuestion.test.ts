import type { WorkflowRunDetail } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { questionParts, stepTexts } from "./approvalQuestion";

const study = "J'ai relu le ticket.\nMerges acme/web#7 at commit aaaaaaa.\nOn garde les deux ?";

/** What a run gave: each bot's answers, then what its other steps read. */
const run = (
  bots: ReadonlyArray<object | string>,
  read: ReadonlyArray<object | string> = [],
): WorkflowRunDetail =>
  ({
    steps: [
      ...bots.map((answers) => ({
        result: typeof answers === "string" ? answers : { answers, used: [] },
      })),
      ...read.map((result) => ({ result })),
      { result: null },
    ],
  }) as never;
const parts = (question: string, detail: WorkflowRunDetail | null) =>
  questionParts(question, stepTexts(detail));

it("titles an approval with its owner's line, past what a bot is known to have answered", () => {
  expect(parts(`${study}\n\nPasser VEL-52 en Done`, run([{ study: ` ${study}\n` }]))).toEqual({
    title: "Passer VEL-52 en Done",
    explanation: study,
  });
  expect(parts(`${study}\nクローズしますか？`, run([{ study }])).title).toBe("クローズしますか？");
  expect(parts("true\nFermer ?", run([{ same: true }])).title).toBe("Fermer ?");
  expect(parts("a, b\nFermer ?", run([{ labels: ["a", "b"] }])).title).toBe("Fermer ?");
});

it("keeps the first line when no bot is known to have written it, whatever asks below", () => {
  const description = "Le calendrier saute un jour.\nApprouver sans relire ?";
  expect(parts(description, run([], [{ description }]))).toEqual({
    title: "Le calendrier saute un jour.",
    explanation: "Approuver sans relire ?",
  });
  expect(parts(`${description}\nFermer VEL-55 ?`, run([], [{ description }])).title).toBe(
    "Le calendrier saute un jour.",
  );
  expect(parts(`${study}\nFermer VEL-55 ?`, null).title).toBe("J'ai relu le ticket.");
  expect(parts("", run([]))).toEqual({ title: "", explanation: "" });
});

it("keeps the first line when the server kept only the start of an answer", () => {
  const long = `${study}\n${"Un détail. ".repeat(800)}\nTout fermer ?`;
  const cut = `${JSON.stringify({ answers: { long } }).slice(0, 8_000)}…`;
  expect(parts(`${long}\nFermer VEL-55 ?`, run([cut])).title).toBe("J'ai relu le ticket.");
  expect(parts(`${study}\nTout fermer ?`, run([{ study }, cut])).title).toBe(
    "J'ai relu le ticket.",
  );
});

it("keeps a first line the owner wrote around a bot's answer", () => {
  const { title, explanation } = parts(
    `Avis de Kiki : ${study}\nPasser VEL-52 en Done ?`,
    run([{ study }]),
  );
  expect(title).toBe("Avis de Kiki : J'ai relu le ticket.");
  expect(explanation).toContain("Passer VEL-52 en Done ?");
  expect(parts("Fermer VEL-55 ?\n\nDoublon.", run([{ key: "VEL-55" }])).title).toBe(
    "Fermer VEL-55 ?",
  );
});

it("does not cut in two a question of several lines", () => {
  expect(parts("Fermer VEL-55\net garder VEL-41 ?", run([{ study }]))).toEqual({
    title: "Fermer VEL-55",
    explanation: "et garder VEL-41 ?",
  });
  const asked = `${study}\n\nFermer VEL-55\net garder VEL-41 ?`;
  expect(parts(asked, run([{ study }]))).toEqual({ title: "Fermer VEL-55", explanation: asked });
});

it("passes over the lines another step gave, and those a bot's answer runs into", () => {
  const description = "Le calendrier saute un jour.\nApprouver sans relire ?";
  const detail = run([{ study, key: "VEL-55" }], [{ description }]);
  expect(parts(`${study}\n${description}\nFermer VEL-55 ?`, detail).title).toBe("Fermer VEL-55 ?");
  expect(parts(`${study}\nAvis : ${study}\nFermer VEL-55 ?`, detail).title).toBe("Fermer VEL-55 ?");
  expect(parts(`${study}\n${description}\nVEL-55`, detail).title).toBe("J'ai relu le ticket.");
  expect(parts(study, detail).title).toBe("J'ai relu le ticket.");
});

it("tells a bot's answer from the question with a secret withheld in both", () => {
  const answer = "La clé [withheld] marche encore ?";
  expect(parts(`${answer}\n\nRetirer [withheld] du ticket ?`, run([{ answer }]))).toEqual({
    title: "Retirer [withheld] du ticket ?",
    explanation: answer,
  });
});
