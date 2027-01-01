import type { ChangeRequestTerminology } from "@yunoo/client-runtime/source-control-clients";
import type { GitPreparePullRequestThreadResult } from "@yunoo/contracts";
import { msg, select } from "gt-react";

import { m } from "~/i18n/messages";

import { changeRequestTermKind } from "./changeRequestTerm";

/** What the person must know about a finished checkout, or null when it went as they expect. */
export function pullRequestCheckoutWarning(
  terminology: ChangeRequestTerminology,
  checkout: Pick<GitPreparePullRequestThreadResult, "isOnPullRequestHead" | "isSetupSkipped">,
  hasTask = false,
) {
  const term = changeRequestTermKind(terminology);
  if (!checkout.isOnPullRequestHead) {
    return {
      type: "warning",
      title: m(msg("Checked out, but not confirmed on the latest commit")),
      description: checkout.isSetupSkipped
        ? m(
            msg`This checkout could not be confirmed at the ${select(
              { term },
              {
                mr: "merge request",
                cr: "change request",
                other: "pull request",
              },
            )}'s latest commit, so its code may differ. Local commits or uncommitted work keep a checkout where it is. The setup script was not run. This ${select(
              { term },
              {
                mr: "merge request",
                cr: "change request",
                other: "pull request",
              },
            )} may come from outside the repository. If you trust its code, run the setup script from the thread's actions.`,
          )
        : m(
            msg`This checkout could not be confirmed at the ${select(
              { term },
              {
                mr: "merge request",
                cr: "change request",
                other: "pull request",
              },
            )}'s latest commit, so its code may differ. Local commits or uncommitted work keep a checkout where it is.`,
          ),
    } as const;
  }
  if (!checkout.isSetupSkipped) return null;
  return {
    type: "warning",
    title: hasTask
      ? m(msg("Checkout ready, setup script not run"))
      : m(msg("Checked out, setup script not run")),
    description: hasTask
      ? m(
          msg`The task is in the composer. Read it over, then send. This ${select(
            { term },
            {
              mr: "merge request",
              cr: "change request",
              other: "pull request",
            },
          )} may come from outside the repository. If you trust its code, run the setup script from the thread's actions.`,
        )
      : m(
          msg`This ${select(
            { term },
            {
              mr: "merge request",
              cr: "change request",
              other: "pull request",
            },
          )} may come from outside the repository. If you trust its code, run the setup script from the thread's actions.`,
        ),
  } as const;
}
