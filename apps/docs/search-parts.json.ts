import { sections } from "./place.ts";
import { searchParts } from "./search.ts";

const files = import.meta.glob<string>("../../docs/user/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

export const prerender = true;

/** What client/docs.ts searches, downloaded the first time someone types. */
export const GET = () =>
  Response.json(
    searchParts(sections, (file) => {
      const text = files[`../../docs/user/${file}`];
      if (text === undefined) throw new Error(`The index lists docs/user/${file}: no such file.`);
      return text;
    }),
  );
