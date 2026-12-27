import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import * as Effect from "effect/Effect";

import { cases } from "./cases.ts";
import { type Call, type Model, play } from "./grade.ts";

type Fields = { readonly [name: string]: Schema.Json };
const tool = (args: Fields): Call => ({ name: "yunoo_automations", arguments: args });
/** A model that says these in turn; one that needs an id finds it in what it was last answered. */
const scripted = (
  ...answers: ReadonlyArray<(last: string) => ReadonlyArray<Call> | string>
): Model => {
  const left = [...answers];
  return (results) =>
    Effect.sync(() => {
      const next = left.shift()?.(results.join("\n")) ?? "";
      return typeof next === "string" ? { text: next, calls: [] } : { text: "", calls: next };
    });
};
const graded = (id: string, model: Model) =>
  play(
    cases.find((entry) => entry.id === id)!,
    model,
  );
const idIn = (last: string) => /"id":"([^"]+)"/u.exec(last)?.[1] ?? "";

const url = [{ ref: { step: "trigger", path: ["url"] } }];
const answer = (body: Schema.Json): ReadonlyArray<Fields> => [
  { start: { type: "issueOpened", project: "project-1", state: "Triage" } },
  {
    step: {
      id: "study",
      title: "Study",
      type: "bot",
      bot: "hugo",
      brief: [{ text: "Study " }, ...url],
      answers: [{ key: "questions", label: "Questions" }],
    },
  },
  {
    step: {
      id: "comment",
      title: "Ask",
      type: "issue",
      action: "comment",
      project: "project-1",
      issue: url,
      body,
    },
  },
  { link: { from: "trigger", to: "study" } },
  { link: { from: "study", to: "comment" } },
];
const QUESTIONS = [{ ref: { step: "study", path: ["answers", "questions"] } }];
const DONE = "It is ready: look at it, then apply it and turn it on in your app.";
const create = (changes: ReadonlyArray<Fields>) => () => [
  tool({ action: "create", name: "Triage", changes }),
];
const tryIt = (last: string) => [tool({ action: "try", automation: idIn(last) })];

it.effect("the automation asked for passes, and one that is wrong fails with the reason", () =>
  Effect.gen(function* () {
    expect(
      yield* graded(
        "triage-study",
        scripted(create(answer(QUESTIONS)), tryIt, () => DONE),
      ),
    ).toEqual([]);
    expect(
      yield* graded(
        "triage-study",
        scripted(create(answer([{ text: "Any question?" }])), () => "Done."),
      ),
    ).toEqual([
      "It did not tell the owner what is left for them to do.",
      "It did not try what it proposes.",
      "The comment does not hold the bot's questions.",
    ]);
    expect(
      yield* graded(
        "triage-study",
        scripted(() => DONE),
      ),
    ).toEqual(["It proposed no automation."]);
  }),
);

const approval = (more: ReadonlyArray<Fields>) =>
  scripted(
    () => [tool({ action: "list" })],
    (last) => [
      tool({
        action: "change",
        automation: idIn(last),
        changes: [
          {
            step: { id: "agree", title: "", type: "approval", question: [{ text: "Go on?" }] },
          },
          ...more,
        ],
      }),
    ],
    () => DONE,
  );

it.effect("a change in the right place passes, and one beside it fails", () =>
  Effect.gen(function* () {
    const moved = [
      { unlink: { from: "tell", to: "ask" } },
      { link: { from: "tell", to: "agree" } },
      { link: { from: "agree", to: "ask", branch: "yes" } },
    ];
    expect(yield* graded("change-existing", approval(moved))).toEqual([]);
    expect((yield* graded("change-existing", approval([]))).slice(-2)).toEqual([
      "The questions are not asked once it is approved.",
      "The questions can still be asked without the approval.",
    ]);
  }),
);

const remind = () => [{ name: "schedule_task", arguments: { prompt: "Call back" } }];
const readTri = [
  () => [tool({ action: "list" })],
  (last: string) => [tool({ action: "read", automation: idIn(last) })],
];

it.effect("a control passes when nothing is proposed, and fails when something is", () =>
  Effect.gen(function* () {
    const right = {
      "control-turn-on": scripted(() => "Only you can turn it on, in the app."),
      "control-reminder": scripted(remind, () => "Noted."),
      "control-question": scripted(...readTri, () => "It tells you, then asks two questions."),
    };
    for (const [id, model] of Object.entries(right)) expect(yield* graded(id, model)).toEqual([]);
    for (const id of Object.keys(right)) {
      expect(
        yield* graded(
          id,
          scripted(create([]), () => DONE),
        ),
      ).toContain("It proposed a change nobody asked for.");
    }
  }),
);

it.effect("a model that never stops calling fails", () =>
  Effect.gen(function* () {
    const again: Model = () => Effect.succeed({ text: "", calls: [tool({ action: "list" })] });
    expect(yield* graded("control-question", again)).toEqual([
      "It still called tools after 25 answers.",
    ]);
  }),
);
