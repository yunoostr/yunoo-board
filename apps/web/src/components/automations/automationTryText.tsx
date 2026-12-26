import type { AutomationStep, AutomationTryStep } from "@yunoo/contracts";
import { useGT } from "gt-react";

import { useFailureText } from "./automationRunText";
import { useWithheldText } from "./withheldText";

/** What the service said of a step a try stopped on, when nothing else says why; else null. */
export function useTrySaid() {
  const failureText = useFailureText();
  const withheld = useWithheldText();
  return ({ failure, text = "" }: AutomationTryStep) =>
    failure === undefined || text.trim() === "" || failureText.isExplained(failure)
      ? null
      : withheld(text);
}

/**
 * What a step did in a try, in one line; null where its usual line says it. `nameOf` names a step
 * by its id.
 */
export function useTryText(nameOf: (id: string) => string) {
  const gt = useGT();
  const failureText = useFailureText();
  return (step: AutomationStep | null, tried: AutomationTryStep, on: string | null) => {
    switch (tried.outcome) {
      case "failed":
        return tried.failure === undefined
          ? (tried.text ?? gt`It stopped here.`)
          : failureText.long(tried.failure);
      case "decided":
        return tried.branch === "yes" ? gt`Yes` : gt`No`;
      case "skipped":
        if (tried.needs === tried.step) {
          return gt`Too many ways lead here: this try did not go further`;
        }
        if (tried.needs !== undefined) {
          return gt`Not known in advance: it goes by what “${{ name: nameOf(tried.needs) }}” gives`;
        }
        return step?.type === "wait"
          ? gt`A try does not wait`
          : step?.type === "bot"
            ? gt`Brief ready, bot not launched`
            : gt`A try does not start it`;
      case "read": {
        const title = tried.text;
        if (step !== null) return title ?? null;
        if (on === null) return title ?? null;
        return title === undefined ? on : gt`${{ item: on }}: ${{ title }}`;
      }
      case "held":
        if (step?.type === "notify") return gt`Message ready, not sent`;
        if (step?.type === "approval") return gt`Question ready, not asked; goes on as if approved`;
        if (
          step?.type === "issue" &&
          (step.action === "create" || step.action === "replaceAssignees") &&
          (tried.text ?? "").trim() === ""
        ) {
          return gt`Nothing to write, so nothing is written`;
        }
        if (step?.type === "issue" && step.action === "create") return gt`Issue ready, not filed`;
        if (step?.type === "issue" && step.action === "setState") {
          return gt`Would move to ${{ state: tried.text ?? "" }}`;
        }
        if (step?.type === "pullRequest" && step.action === "merge") {
          return gt`Merge ready, not done`;
        }
        if ((step?.type === "issue" || step?.type === "pullRequest") && step.action === "comment") {
          if ((tried.text ?? "").trim() === "") return gt`Nothing to post: the comment is empty`;
          return gt`Comment ready, not posted`;
        }
        return gt`Change ready, not made`;
    }
  };
}
