import type { ProviderRequestKind } from "@yunoo/contracts";
import { useGT } from "gt-react";

/**
 * How an approval is said, by what it asks: its title, what its exact text is, and who wrote it.
 * `name` is the bot or the sub-agent that asks, null when none is known.
 */
export function useApprovalWords(requestKind: ProviderRequestKind, name: string | null) {
  const gt = useGT();
  const askedBy = name === null ? gt`Asked by the agent` : gt`Asked by ${{ name }}`;
  switch (requestKind) {
    case "command":
      return {
        title:
          name === null
            ? gt`The agent wants to run a command`
            : gt`${{ name }} wants to run a command`,
        // The lines are counted instead.
        kind: undefined,
        author: name === null ? gt`Written by the agent` : gt`Written by ${{ name }}`,
      };
    case "file-read":
      return {
        title:
          name === null ? gt`The agent wants to read a file` : gt`${{ name }} wants to read a file`,
        kind: gt`File to read`,
        author: askedBy,
      };
    case "file-change":
      return {
        title:
          name === null
            ? gt`The agent wants to change files`
            : gt`${{ name }} wants to change files`,
        kind: gt`What it asks to change`,
        author: askedBy,
      };
    case "mcp-elicitation":
      return {
        title:
          name === null
            ? gt`A tool of the agent asks for your approval`
            : gt`A tool of ${{ name }} asks for your approval`,
        kind: gt`What the tool asks`,
        author: gt`Written by the tool`,
      };
    case "permission":
      return {
        title:
          name === null
            ? gt`The agent asks for a permission`
            : gt`${{ name }} asks for a permission`,
        kind: gt`Permission asked for`,
        author: askedBy,
      };
  }
}
