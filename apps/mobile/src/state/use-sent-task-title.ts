import { sentTaskTitle } from "@yunoo/client-runtime/state/botMailRows";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { useMessages } from "gt-react-native";

import { useEnvironmentBots } from "./bot-directory";

/** The title of a thread to show: one the server wrote for a bot's mail, in the reader's language. */
export function useSentTaskTitle(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "title">,
): string {
  return sentTaskTitle(thread.title, useEnvironmentBots(thread.environmentId), useMessages());
}
