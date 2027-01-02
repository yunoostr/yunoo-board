import { type Part, search } from "../search.ts";

export interface Answer {
  readonly query: string;
  readonly results: ReturnType<typeof search>;
  /** What to say when there is no result. */
  readonly message: string;
}

/** Takes what is typed in the search, one letter after the other, and shows the last answer only. */
export function createQuestions(
  load: () => Promise<readonly Part[]>,
  show: (answer: Answer) => void,
  openFirst: () => void,
) {
  let turn = 0;
  let isWaiting = false;
  let wasEntered = false;
  return {
    async ask(query: string) {
      turn += 1;
      const mine = turn;
      wasEntered = false;
      isWaiting = query !== "";
      // At once: while the docs load, Enter must not open what was proposed before.
      show({ query, results: [], message: "" });
      if (!query) return;
      let results: Answer["results"] = [];
      let message = "";
      try {
        results = search(await load(), query);
        if (results.length === 0) {
          message = `Nothing about "${query}". Try one word, such as "bot" or "approval".`;
        }
      } catch {
        message = "The search did not load. Check your connection, then type again.";
      }
      if (mine !== turn) return;
      isWaiting = false;
      show({ query, results, message });
      if (wasEntered) openFirst();
    },
    /** Enter was pressed: before the answer, it opens the first result when it comes. */
    enter() {
      wasEntered = isWaiting;
    },
  };
}
