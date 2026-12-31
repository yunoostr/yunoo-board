import { describe, expect, it } from "vite-plus/test";

import { latestNotes, noteDayText } from "./bot-notes.logic";

const INDEX = `# Memory

Ask Paul before firing the large kiln.

- 2026-11-04 [Glazes that crack](memory/glazes.md): the blue one
- [Opening hours](./memory/hours.md)
- 2026-12-12 [Class prices](memory/prices.md): since January
- [The shop](https://pots.example)
`;
const notes = latestNotes(INDEX);

it("lists the notes latest first, and the ones without a day at the end", () => {
  expect(notes.map(({ title }) => title)).toEqual([
    "Class prices",
    "Glazes that crack",
    "Opening hours",
  ]);
});

describe("the day of a note", () => {
  const day = (title: string, year: number) =>
    noteDayText(
      notes.find((note) => note.title === title)!,
      "en-GB",
      new Date(year, 11, 30),
    );

  it("has its year only once it is another one", () => {
    expect(day("Class prices", 2026)).toBe("12 December");
    expect(day("Class prices", 2027)).toBe("12 December 2026");
  });

  it("is the file of a note without one", () => {
    expect(day("Opening hours", 2026)).toBe("memory/hours.md");
  });
});
