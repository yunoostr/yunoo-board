import { describe, expect, it } from "vite-plus/test";

import { questionIsSettled } from "./questionSteps";

const question = (more: Partial<Parameters<typeof questionIsSettled>[0]> = {}) =>
  ({
    id: "photo",
    header: "Photo",
    question: "Which photo for the poster?",
    multiSelect: false,
    options: [
      { label: "Hands on the wheel (Recommended)", description: "Taken at night" },
      { label: "Glazed bowls", description: "Colorful" },
    ],
    ...more,
  }) as Parameters<typeof questionIsSettled>[0];

describe("a question among several", () => {
  it("can be left once it is answered, by a choice or in one's own words", () => {
    expect(questionIsSettled(question(), {})).toBe(false);
    expect(
      questionIsSettled(question(), { photo: { selectedOptionValues: ["Glazed bowls"] } }),
    ).toBe(true);
    expect(questionIsSettled(question(), { photo: { customAnswer: "The kiln" } })).toBe(true);
  });

  it("can be left unanswered when it is not required", () => {
    expect(questionIsSettled(question({ options: [], required: false }), {})).toBe(true);
    expect(questionIsSettled(question({ options: [] }), {})).toBe(false);
  });
});
