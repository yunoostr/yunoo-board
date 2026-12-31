import {
  CommandId,
  INBOX_ANSWER_LIMIT,
  OrchestrationV2DispatchCommandError,
  QUESTION_ALREADY_ANSWERED_MESSAGE,
  QUESTION_NO_LONGER_OPEN_MESSAGE,
} from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import {
  answerFailure,
  mayAnswer,
  textsLeftBehind,
  textsNotIn,
  typedTexts,
  withUnsentText,
} from "./questionAnswer.ts";

it("lets one answer leave at a time, and none once the question is closed", () => {
  expect(mayAnswer(undefined)).toBe(true);
  expect(mayAnswer({ status: "sending", option: null })).toBe(false);
  expect(mayAnswer({ status: "failed", message: "Gone" })).toBe(true);
  expect(mayAnswer({ status: "closed", here: false })).toBe(false);
});

it("keeps each text once, the question kept last at the end", () => {
  const kept = withUnsentText({ glaze: { color: ["Ash"] }, paper: { a: ["Yes"] } }, "glaze", {
    color: ["Ash", "Two coats"],
  });
  expect(Object.entries(kept)).toEqual([
    ["paper", { a: ["Yes"] }],
    ["glaze", { color: ["Ash", "Two coats"] }],
  ]);
  expect(withUnsentText(kept, "glaze", {})).toBe(kept);
});

it("leaves behind what the answer that was taken does not say", () => {
  const typed = { color: { customAnswer: "Ash glaze" }, paper: { customAnswer: "Yes" } };
  expect(textsLeftBehind(typed, { color: "Celadon", paper: "Yes" })).toEqual({
    color: ["Ash glaze"],
  });
  expect(textsLeftBehind(typed, null)).toEqual({ color: ["Ash glaze"], paper: ["Yes"] });
  expect(textsLeftBehind(undefined, null)).toEqual({});
});

it("tells an answer that came first from one that nobody gave, and from a failure", () => {
  const refused = (message: string) =>
    answerFailure(
      new OrchestrationV2DispatchCommandError({
        commandId: CommandId.make("answer"),
        commandType: "answer",
        message,
      }),
    );
  expect(refused(QUESTION_ALREADY_ANSWERED_MESSAGE)).toMatchObject({
    status: "closed",
    answered: true,
  });
  expect(refused(QUESTION_NO_LONGER_OPEN_MESSAGE)).toMatchObject({
    status: "closed",
    answered: false,
  });
  expect(refused("The bot is gone.")).toEqual({
    status: "failed",
    message: "The answer did not go through: The bot is gone. Nothing is lost: send it again.",
  });
  expect(answerFailure(new Error("socket closed"))).toEqual({
    status: "failed",
    message:
      "We could not confirm that the answer went through. Nothing is lost: send it again, only the first one counts.",
  });
});

it("reads what was typed, and nothing of what was picked", () => {
  expect(typedTexts({ a: { customAnswer: " Ash " }, b: { customAnswer: "  " }, c: {} })).toEqual({
    a: ["Ash"],
  });
  expect(typedTexts(undefined)).toEqual({});
});

it("compares each text with the answer to its own question", () => {
  const typed = { color: ["Ash glaze"], paper: ["Yes"] };
  expect(textsNotIn({ color: "Celadon", paper: "Yes " }, typed)).toEqual(["Ash glaze"]);
  // The same words given to another question did not leave as this one's answer.
  expect(textsNotIn({ color: "Yes" }, { paper: ["Yes"] })).toEqual(["Yes"]);
  expect(textsNotIn({ color: ["Celadon", "Ash glaze"] }, { color: ["Ash glaze"] })).toEqual([]);
  expect(textsNotIn(null, typed)).toEqual(["Ash glaze", "Yes"]);
});

it("knows a long answer that the inbox cut", () => {
  const long = "glaze ".repeat(500).trim();
  const cut = `${long.slice(0, INBOX_ANSWER_LIMIT - 1)}…`;
  expect(textsNotIn({ color: cut }, { color: [long] })).toEqual([]);
  expect(textsNotIn({ color: "gl…" }, { color: [long] })).toEqual([long]);
});
