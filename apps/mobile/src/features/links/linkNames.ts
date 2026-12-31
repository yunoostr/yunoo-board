import type { LinearReferenceAnswer } from "@yunoo/client-runtime/state/linear-workspace";
import {
  threadIssueKeyOf,
  type EnvironmentId,
  type IssueRef,
  type LinearReference,
  type PullRequestState,
  type ThreadPullRequestKey,
} from "@yunoo/contracts";
import { parseThreadLinkHref } from "@yunoo/shared/threadLinks";
import { AsyncResult, Atom } from "effect/reactivity";

import { readThreadLinkTitle } from "../../state/entities";
import { linkedIssueTitlesAtom } from "../../state/issues";
import { linearWorkspaceEnvironment } from "../../state/linear";
import { knownPullRequest } from "../../state/use-thread-pr";
import type { WebLink } from "./badgeTarget";

export interface LinkName {
  readonly title: string | null;
  readonly pullRequestState?: PullRequestState | "draft";
  /** What the server's copies of Linear say; null until they answer, or when they cannot. */
  readonly linear?: LinearReferenceAnswer | null;
}

/** What to look up for one link. Reading it asks neither Linear nor a source control host. */
export type LinkNameQuestion = { readonly href: string } & (
  | { readonly kind: "thread" }
  | { readonly kind: "linear"; readonly reference: LinearReference }
  | { readonly kind: "pull-request"; readonly pullRequest: ThreadPullRequestKey }
  | { readonly kind: "issue"; readonly issue: IssueRef }
);

export function linkNameQuestion(href: string, link: WebLink | null): LinkNameQuestion | null {
  if (link === null) return parseThreadLinkHref(href) === null ? null : { href, kind: "thread" };
  const { target, issue } = link;
  switch (target.kind) {
    case "linear":
      return { href, kind: "linear", reference: target.reference };
    case "pull-request": {
      const { host, repository } = target;
      const pullRequest = { host, repository, number: Number(target.number.slice(1)) };
      return { href, kind: "pull-request", pullRequest };
    }
    case "issue":
      return issue === null ? null : { href, kind: "issue", issue };
    default:
      return null;
  }
}

function readName(
  get: <A>(atom: Atom.Atom<A>) => A,
  environmentId: EnvironmentId,
  question: LinkNameQuestion,
): LinkName {
  switch (question.kind) {
    case "thread": {
      const link = parseThreadLinkHref(question.href);
      return { title: link === null ? null : readThreadLinkTitle(get, link, environmentId) };
    }
    case "linear": {
      const answer = AsyncResult.getOrElse(
        get(linearWorkspaceEnvironment.reference({ environmentId, input: question.reference })),
        () => null,
      );
      return { title: answer?.summary?.title ?? null, linear: answer };
    }
    case "pull-request": {
      const summary = get(knownPullRequest(question.pullRequest));
      if (summary === null) return { title: null };
      const state = summary.state === "open" && summary.isDraft === true ? "draft" : summary.state;
      return { title: summary.title, pullRequestState: state };
    }
    case "issue": {
      const { host } = question.issue;
      if (host === undefined) return { title: null };
      const key = `${environmentId}:${threadIssueKeyOf({ ...question.issue, host })}`;
      return { title: get(linkedIssueTitlesAtom).get(key) ?? null };
    }
  }
}

export type LinkNames = Readonly<Record<string, LinkName>>;

const linkNamesByQuestions = Atom.family((key: string) => {
  const [environmentId, questions]: [EnvironmentId, ReadonlyArray<LinkNameQuestion>] =
    JSON.parse(key);
  return Atom.make((get): LinkNames =>
    Object.fromEntries(
      questions.map((question) => [question.href, readName(get, environmentId, question)]),
    ),
  ).pipe(
    Atom.withEquality((previous, next) => JSON.stringify(previous) === JSON.stringify(next)),
    Atom.withLabel("mobile:link-names"),
  );
});

const noLinkNamesAtom = Atom.make<LinkNames>({}).pipe(Atom.withLabel("mobile:link-names:none"));

/** One atom for all the links of a text, so names that come together draw it once. */
export const linkNamesAtom = (
  environmentId: EnvironmentId | null,
  questions: ReadonlyArray<LinkNameQuestion>,
): Atom.Atom<LinkNames> =>
  environmentId === null || questions.length === 0
    ? noLinkNamesAtom
    : linkNamesByQuestions(JSON.stringify([environmentId, questions]));
