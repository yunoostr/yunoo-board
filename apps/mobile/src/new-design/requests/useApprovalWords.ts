import type { ProviderRequestKind } from "@yunoo/contracts";
import { useGT } from "gt-react-native";

/**
 * What an approval asks, in Yunoo's words: its title, what its exact text is and who wrote it, and
 * what each answer does. `name` is the bot or the sub-agent that asks, null when none is known.
 */
export function useApprovalWords(kind: ProviderRequestKind, name: string | null) {
  const gt = useGT();
  const once = gt`Just this once`;
  switch (kind) {
    case "command":
      return {
        title: gt`Run this command?`,
        text: name === null ? gt`Command, from the agent` : gt`Command, written by ${{ name }}`,
        allows: once,
        refuses: gt`Nothing is run`,
      };
    case "file-read":
      return {
        title: gt`Read this file?`,
        text: gt`File to read`,
        allows: once,
        refuses: gt`The file stays closed`,
      };
    case "file-change":
      return {
        title: gt`Change this file?`,
        text: name === null ? gt`Change, from the agent` : gt`Change, written by ${{ name }}`,
        allows: gt`This change`,
        refuses: gt`Nothing changes`,
      };
    case "mcp-elicitation":
      return {
        title: gt`Say yes to this tool?`,
        text: gt`What the tool asks, in its own words`,
        allows: once,
        refuses: gt`The tool goes without`,
      };
    case "permission":
      return {
        title: gt`Give this permission?`,
        text:
          name === null
            ? gt`Permission asked for by the agent`
            : gt`Permission asked for by ${{ name }}`,
        allows: once,
        refuses: gt`Nothing is allowed`,
      };
  }
}
