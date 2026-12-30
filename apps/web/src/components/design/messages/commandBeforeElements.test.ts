import { describe, expect, it } from "vite-plus/test";

import { commandBeforeElements, isAtCommandStart } from "./commandBeforeElements";

const home = "[Home](yunoo-context://v1/design-element/design-element_home)";
const thread = "[Plan](yunoo-context://v1/thread/thread_plan)";

describe("a command in a message with an element", () => {
  it.each([
    [
      "goes first, before what it is about",
      `${home} /review the colors`,
      `/review the colors ${home}`,
    ],
    ["alone too", `${home} /review`, `/review ${home}`],
    ["on several lines", `${home}\n/review\n- colors`, `/review\n- colors\n${home}`],
    ["stays first", `/review ${home} please`, `/review ${home} please`],
    ["goes without it when it takes nothing", `${home} /compact`, "/compact"],
    ["wherever the label is", `/clear ${home} `, "/clear"],
    ["and when it leaves for elsewhere", `${home} /feedback too slow`, "/feedback too slow"],
    ["and when one word more would be a goal", `${home} /goal pause`, "/goal pause"],
    ["opens a side chat", `${home} /side`, "/side"],
  ])("%s", (_, prompt, sent) => {
    expect(commandBeforeElements(prompt)).toBe(sent);
  });

  it.each([
    ["words", `${home} is too dark`],
    ["a path", `${home} /home/me/page.tsx is wrong`],
    ["a slash among words", `${home} use /review`],
    ["another label first", `${thread} /review`],
    ["no element", " /review "],
  ])("leaves %s alone", (_, prompt) => {
    expect(commandBeforeElements(prompt)).toBe(prompt);
  });

  it("is offered as at the start when only elements come before", () => {
    const at = (before: string) => isAtCommandStart(`${before}/re`, before.length);
    expect([at(""), at(`${home} `), at(`${home}\n`)]).toEqual([true, true, true]);
    expect([at(" "), at(`${home} see `), at(`${thread} `)]).toEqual([false, false, false]);
  });
});
