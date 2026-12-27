import type { AutomationTryResult } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";

import { sourceName } from "./AutomationIcon";
import { useConjunction } from "./automationText";

/** The services or repositories that gave no answer, in a sentence; null when all answered. */
export function useSilentText() {
  const gt = useGT();
  const conjunction = useConjunction();
  const listOf = (names: ReadonlyArray<string>) => conjunction(names.map(sourceName));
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
                one: part`${{ services: listOf(unavailable) }} did not answer: what it holds is not looked at here.`,
                other: part`${{ services: listOf(unavailable) }} did not answer: what they hold is not looked at here.`,
              },
            )}`,
          ]),
      ...(waits.length === 0
        ? []
        : [
            gt`${plural(
              { count: waits.length },
              {
                one: part`${{ services: listOf(waits) }} asks to wait: what it holds is not looked at here.`,
                other: part`${{ services: listOf(waits) }} ask to wait: what they hold is not looked at here.`,
              },
            )}`,
          ]),
      gt`Try again in a moment.`,
    ].join(" ");
  };
}
