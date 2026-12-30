import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { use } from "react";

import { pullRequestTarget, type PullRequestParams } from "./usePullRequestDiff";

const sendingAtom = Atom.family((key: string) =>
  Atom.make<{ readonly busy: boolean; readonly error: string | null }>({
    busy: false,
    error: null,
  }).pipe(Atom.keepAlive, Atom.withLabel(`mobile-pull-request-sending:${key}`)),
);

/**
 * What is on its way for a pull request. It outlives the screen that sent it: a sheet closed and
 * opened again cannot send the same thing twice, and still says why it was refused.
 */
export function usePullRequestSending(
  params: PullRequestParams,
  what: "review" | "comment" | "merge",
) {
  const registry = use(RegistryContext);
  const atom = sendingAtom(JSON.stringify([what, pullRequestTarget(params)]));
  const { busy, error } = useAtomValue(atom);
  return {
    busy,
    error,
    /** False when it already left. */
    begin: () => {
      if (registry.get(atom).busy) return false;
      registry.set(atom, { busy: true, error: null });
      return true;
    },
    end: (error: string | null) => registry.set(atom, { busy: false, error }),
  };
}
