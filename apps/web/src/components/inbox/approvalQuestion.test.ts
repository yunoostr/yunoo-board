import type { WorkflowRunDetail } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { botAnswers, questionParts } from "./approvalQuestion";

const study = "J'ai relu le ticket.\nMerges acme/web#7 at commit aaaaaaa.\nOn garde les deux ?";

it("titles an approval with what its owner asks, past what a bot answered", () => {
  const question = `${study}\n\nPasser VEL-52 en Done ?`;
  expect(questionParts(question, [study])).toEqual({
    title: "Passer VEL-52 en Done ?",
    explanation: study,
  });
  expect(questionParts(`Étude de Hugo : ${study}\nPasser VEL-52 en Done ?`, [study]).title).toBe(
    "Passer VEL-52 en Done ?",
  );
  expect(questionParts(`Valider ce plan\n${study}`, [study]).title).toBe("Valider ce plan");
  expect(questionParts(`${study}\nクローズしますか？`, [study]).title).toBe("クローズしますか？");
});

it("keeps in the title what a bot answered inside the owner's own sentence", () => {
  expect(questionParts("Fermer VEL-55 ?\n\nDoublon de VEL-41.", ["VEL-55"]).title).toBe(
    "Fermer VEL-55 ?",
  );
});

it("tells a bot's answer from the question with a secret withheld in both", () => {
  const answer = "La clé [withheld] marche encore ?";
  expect(questionParts(`${answer}\n\nRetirer [withheld] du ticket ?`, [answer])).toEqual({
    title: "Retirer [withheld] du ticket ?",
    explanation: answer,
  });
});

it("titles a question that is a bot's answer alone, or whose run is not known", () => {
  expect(questionParts(study, [study]).title).toBe("J'ai relu le ticket.");
  expect(questionParts("Fermer VEL-55 ?\nLes deux se valent, non ?").title).toBe("Fermer VEL-55 ?");
  expect(questionParts("Voici mon étude.\nFermer VEL-55 ?").title).toBe("Fermer VEL-55 ?");
  expect(questionParts("")).toEqual({ title: "", explanation: "" });
});

it("reads the answers of the bots of a run, and nothing else its steps gave", () => {
  const steps = [
    { name: "study/uses", result: { answers: { plan: " Le plan ", missing: true, none: "" } } },
    { name: "tell", result: { commented: true } },
    { name: "read", result: "Le ticket" },
  ];
  expect(botAnswers({ steps } as unknown as WorkflowRunDetail)).toEqual(["Le plan"]);
  expect(botAnswers(null)).toEqual([]);
});
