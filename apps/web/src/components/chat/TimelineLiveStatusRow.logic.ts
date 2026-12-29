import {
  resolveWorkEntryToolPresentation,
  toolGroupAction,
} from "@yunoo/client-runtime/work-log/presentation";
import { msg } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";
import type { WorkLogEntry } from "../../session-logic";

/**
 * A step in plain words, without the command or the file: the line then holds still while the agent
 * runs one command after another.
 */
export function liveStepLabel(step: WorkLogEntry, resolve: MessageResolver): string {
  const presentation = resolveWorkEntryToolPresentation(
    { ...step, toolLifecycleStatus: "inProgress" },
    undefined,
    resolve,
  );
  if (presentation) return presentation.displayName;
  switch (toolGroupAction(step)) {
    case "read":
      return resolve(msg`Reading files`);
    case "edit":
      return resolve(msg`Editing files`);
    case "command":
      return resolve(msg`Running commands`);
    case "file-search":
    case "code-search":
      return resolve(msg`Searching the project`);
    case "search":
      return resolve(msg`Searching the web`);
    default: {
      const source = step.toolSource?.name;
      return source ? resolve(msg`Using ${{ source }}`) : resolve(msg`Working...`);
    }
  }
}
