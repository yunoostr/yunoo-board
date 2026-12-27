import type { EnvironmentAutomationItem } from "@yunoo/client-runtime/state/automationInbox";
import type { AutomationInboxItem, EnvironmentId } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "./atom-registry";

/**
 * What became of an answer to an approval. `closed`: the server says that the request had one
 * already. `unsure`: nothing came back, so it may have been taken.
 */
export type AnswerState = "sending" | "taken" | "closed" | "unsure";

interface GivenAnswer {
  /** When the request was made: one asked again under the same id is another request. */
  readonly askedAt: string;
  readonly approve: boolean;
  readonly state: AnswerState;
  readonly at: string;
}

/** The answers given on this phone. They outlive the page, so leaving it never allows a second one. */
export const givenAnswersAtom = Atom.make<ReadonlyMap<string, GivenAnswer>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-automation-answers"),
);

const keyOf = (environmentId: EnvironmentId, item: Pick<AutomationInboxItem, "id">) =>
  `${environmentId}/${item.id}`;

/** What became of the answer given to `item` from here; null when there is none. */
export const answerTo = (
  answers: ReadonlyMap<string, GivenAnswer>,
  { environmentId, item }: EnvironmentAutomationItem,
) => {
  const given = answers.get(keyOf(environmentId, item));
  return given?.askedAt === item.createdAt ? given : null;
};

/** The item as the server is about to list it, once it took the answer given here. */
export function withAnswer(
  answers: ReadonlyMap<string, GivenAnswer>,
  entry: EnvironmentAutomationItem,
): EnvironmentAutomationItem {
  const { item } = entry;
  if (item.kind !== "approval" || item.outcome !== null) return entry;
  const given = answerTo(answers, entry);
  if (given?.state !== "taken") return entry;
  return {
    ...entry,
    item: { ...item, outcome: given.approve ? "approved" : "refused", doneAt: given.at },
  };
}

/**
 * Takes the one answer a request may have in flight. `begin` says no to a second one until the
 * first came to nothing; `settle` says what became of it, null when the server turned it down.
 */
export function automationAnswer(entry: EnvironmentAutomationItem) {
  const key = keyOf(entry.environmentId, entry.item);
  const put = (given: GivenAnswer | null) => {
    const next = new Map(appAtomRegistry.get(givenAnswersAtom));
    if (given === null) next.delete(key);
    else next.set(key, given);
    appAtomRegistry.set(givenAnswersAtom, next);
  };
  const given = (approve: boolean, state: AnswerState): GivenAnswer => ({
    askedAt: entry.item.createdAt,
    approve,
    state,
    at: new Date().toISOString(),
  });
  return {
    begin: (approve: boolean) => {
      const before = answerTo(appAtomRegistry.get(givenAnswersAtom), entry);
      if (before !== null && before.state !== "unsure") return false;
      put(given(approve, "sending"));
      return true;
    },
    settle: (approve: boolean, state: Exclude<AnswerState, "sending"> | null) =>
      put(state === null ? null : given(approve, state)),
  };
}
