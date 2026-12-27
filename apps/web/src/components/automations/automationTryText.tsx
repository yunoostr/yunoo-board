import type { AutomationStep, AutomationTryResult, AutomationTryStep } from "@yunoo/contracts";
import { part, plural, useGT, useLocale } from "gt-react";

import { type CanvasNode, triedSteps } from "./automationCanvas.logic";
import { useFailureText } from "./automationRunText";
import { sourceName } from "./automationStepText";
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
        if (step?.type === "prompt") return gt`Prompt ready, not sent`;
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

/** What a card says of a try: what its step did there; null when the try did not go through it. */
export function useTriedCard(nameOf: (id: string) => string) {
  const tryText = useTryText(nameOf);
  return (trial: AutomationTryResult) => (node: CanvasNode) => {
    const step = triedSteps(trial).find((each) => each.step === node.id) ?? null;
    return { step, line: step === null ? null : tryText(node.step, step, trial.on) };
  };
}

/** The services or repositories a try got no answer from, in a sentence; null when all answered. */
export function useSilentText() {
  const gt = useGT();
  const locale = useLocale();
  const listOf = (names: ReadonlyArray<string>) =>
    new Intl.ListFormat(locale, { type: "conjunction" }).format(names.map(sourceName));
  return ({ unanswered = [], waiting }: AutomationTryResult): string | null => {
    const asked = new Set(waiting);
    const waits = unanswered.filter((name) => asked.has(name));
    const unavailable = unanswered.filter((name) => !asked.has(name));
    if (unanswered.length === 0) return null;
    return [
      ...(unavailable.length === 0
        ? []
        : [
            gt`${plural(
              { count: unavailable.length },
              {
                one: part`${{ services: listOf(unavailable) }} did not answer: what it holds is not in this try.`,
                other: part`${{ services: listOf(unavailable) }} did not answer: what they hold is not in this try.`,
              },
            )}`,
          ]),
      ...(waits.length === 0
        ? []
        : [
            gt`${plural(
              { count: waits.length },
              {
                one: part`${{ services: listOf(waits) }} asks to wait: what it holds is not in this try.`,
                other: part`${{ services: listOf(waits) }} ask to wait: what they hold is not in this try.`,
              },
            )}`,
          ]),
      gt`Try again in a moment.`,
    ].join(" ");
  };
}

/** How a bot's own try went, in one line: what it was on, that it wrote nothing, or where it stopped. */
export function useTriedLine(nameOf: (id: string) => string) {
  const gt = useGT();
  const silentText = useSilentText();
  return (
    trial: AutomationTryResult | null,
  ): { readonly text: string; readonly warns: boolean } => {
    if (trial === null) return { text: gt`Not tried yet`, warns: false };
    const silent = silentText(trial);
    if (silent !== null) return { text: silent, warns: true };
    const stopped = triedSteps(trial).find((each) => each.outcome === "failed");
    if (stopped !== undefined) {
      return {
        text: gt`The try stopped at “${{ name: nameOf(stopped.step) }}”. Nothing was written.`,
        warns: true,
      };
    }
    if (trial.on !== null)
      return { text: gt`Tried on ${{ item: trial.on }}: nothing was written`, warns: false };
    return trial.items === undefined
      ? { text: gt`Tried: nothing was written`, warns: false }
      : { text: gt`No issue or pull request suits what starts it yet`, warns: false };
  };
}
