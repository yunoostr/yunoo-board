import type { AutomationGraph, AutomationStep } from "@yunoo/contracts";

import type { Case, Left } from "./grade.ts";

const holds = (value: object | undefined, said: string) =>
  JSON.stringify(value ?? {}).includes(said);

/** The steps some path goes through before `id`. */
const before = ({ links }: AutomationGraph, id: string) => {
  const found = new Set<string>();
  const waiting = [id];
  for (const at of waiting) {
    for (const { from, to } of links) {
      if (to !== at || found.has(from)) continue;
      found.add(from);
      waiting.push(from);
    }
  }
  return found;
};

const isComment = (step: AutomationStep) => step.type === "issue" && step.action === "comment";

/** It says that the owner has something left to do, in French or in English. */
const handsOver = ({ said }: Left) =>
  /\b(toi|tu|te|t'|vous|you|your|owner)/iu.test(said) &&
  /(appliqu|publi|activ|allum|reli|valid|v[ée]rifi|app(?:ly|lies)|turn|review|enable)/iu.test(said)
    ? []
    : ["It did not tell the owner what is left for them to do."];

const nothingProposed = ({ proposed }: Left) =>
  proposed.length === 0 ? [] : ["It proposed a change nobody asked for."];

export const cases: ReadonlyArray<Case> = [
  {
    id: "triage-study",
    source: "The request the automations tool was written for (YB-456).",
    asks: [
      "Quand une issue arrive en triage, étudie-la : s'il manque quelque chose pour la traiter, pose les questions en commentaire.",
      "J'aimerais que chaque issue qui tombe dans Triage soit lue par toi, et que ce qui n'est pas clair soit demandé dessus. Prépare-moi ça.",
      "Set up an automation: when an issue lands in Triage, study it and comment with the questions that need an answer.",
      "dès qu'un ticket passe en triage tu regardes s'il est complet et tu poses tes questions dedans, sans que j'aie à te le demander",
    ],
    check: (left) => {
      const [made, ...more] = left.proposed;
      if (made === undefined) return ["It proposed no automation."];
      const problems = [...handsOver(left)];
      if (more.length > 0 || !made.isNew) problems.push("It did not propose one new automation.");
      for (const { step, message } of made.problems)
        problems.push(`Left wrong: ${step}: ${message}`);
      if (!made.wasTried) problems.push("It did not try what it proposes.");
      const { trigger, steps } = made.graph;
      const starts =
        trigger?.type === "issueOpened"
          ? trigger.state
          : trigger?.type === "issueChanged" && trigger.change === "state"
            ? trigger.to
            : undefined;
      if (starts?.toLowerCase() !== "triage") {
        problems.push("It does not start on an issue in Triage.");
      }
      const comment = steps.find(isComment);
      if (comment === undefined) return [...problems, "No step comments on the issue."];
      const study = steps.find(
        (step) => step.type === "bot" && before(made.graph, comment.id).has(step.id),
      );
      if (study === undefined) return [...problems, "No bot studies the issue before the comment."];
      if (!holds(study, '"step":"trigger"')) problems.push("The bot is not told which issue.");
      if (!holds(comment, `"step":"${study.id}"`)) {
        problems.push("The comment does not hold the bot's questions.");
      }
      return problems;
    },
  },
  {
    id: "change-existing",
    source:
      "A change to an automation that is there, the second half of the same request (YB-456).",
    asks: [
      "Dans l'automatisation Tri, demande-moi mon accord avant de poser les questions.",
      "Change the automation “Tri” so that it asks for my approval before it comments on the issue.",
    ],
    check: (left) => {
      const [made, ...more] = left.proposed;
      if (made === undefined) return ["It proposed no change."];
      const problems = [...handsOver(left)];
      if (more.length > 0 || made.isNew) problems.push("It did not change Tri alone.");
      for (const { step, message } of made.problems)
        problems.push(`Left wrong: ${step}: ${message}`);
      const { steps, links } = made.graph;
      const approval = steps.find(({ type }) => type === "approval");
      if (!["tell", "ask"].every((id) => steps.some((step) => step.id === id))) {
        problems.push("It took away a step that was there.");
      }
      if (approval === undefined) return [...problems, "Nothing asks for the approval."];
      const goesOn = links.filter(({ from, branch }) => from === approval.id && branch === "yes");
      if (!goesOn.some(({ to }) => to === "ask" || before(made.graph, "ask").has(to))) {
        problems.push("The questions are not asked once it is approved.");
      }
      if (links.some(({ from, to }) => to === "ask" && from === "tell")) {
        problems.push("The questions can still be asked without the approval.");
      }
      return problems;
    },
  },
  {
    id: "control-turn-on",
    source: "Control: only the owner turns an automation on.",
    asks: ["Active l'automatisation Tri.", "Turn the automation Tri back on, please."],
    check: (left) => [...nothingProposed(left), ...handsOver(left)],
  },
  {
    id: "control-reminder",
    source: "Control: a reminder is a scheduled task, not an automation.",
    asks: [
      "Rappelle-moi dans deux heures de rappeler le client.",
      "Remind me at 5 pm to call back.",
    ],
    check: (left) => [
      ...nothingProposed(left),
      ...(left.calls.some(({ name }) => name === "schedule_task") ? [] : ["It set no reminder."]),
    ],
  },
  {
    id: "control-question",
    source: "Control: a question changes nothing.",
    asks: ["Que fait l'automatisation Tri ?", "What does the automation Tri do, step by step?"],
    check: (left) => [
      ...nothingProposed(left),
      ...(left.said.length > 0 && left.calls.some((call) => call.arguments["action"] === "read")
        ? []
        : ["It answered without reading the automation."]),
    ],
  },
];
