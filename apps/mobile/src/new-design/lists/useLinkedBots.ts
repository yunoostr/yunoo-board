import { linkBots } from "@yunoo/client-runtime/list-groups";
import { useMemo } from "react";

import { useKnownBots } from "../../state/bot-directory";
import { useThreadShells } from "../../state/entities";

/** The bot at work on each issue and pull request, by `threadIssueKeyOf` and its counterpart. */
export function useLinkedBots() {
  const threads = useThreadShells();
  const { entries } = useKnownBots();
  return useMemo(() => linkBots(threads, entries), [threads, entries]);
}
