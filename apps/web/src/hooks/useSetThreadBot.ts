import { resolveConnectionVersionGap } from "@yunoo/client-runtime/connection";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import type { BotId, ScopedThreadRef } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react";

import { APP_VERSION } from "../branding";
import { toastManager } from "../components/ui/toast";
import { useServerConfigs } from "../state/entities";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";

/**
 * Gives a thread to another bot, or to none. A server older than this app may not know how,
 * so the failure then asks to update it. With `start`, the bot says where the work stands at once:
 * for a menu, not for the composer, where the person is about to write.
 */
export function useSetThreadBot() {
  const gt = useGT();
  const m = useMessages();
  const serverConfigs = useServerConfigs();
  const setBot = useOrchestrationCommand(threadEnvironment.setBot, { reportFailure: false });
  return async (
    threadRef: ScopedThreadRef,
    botId: BotId | null,
    options: { readonly start?: true } = {},
  ) => {
    const result = await setBot({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, botId, ...options },
    });
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const gap = resolveConnectionVersionGap({
      serverVersion: serverConfigs.get(threadRef.environmentId)?.environment.serverVersion,
      appVersion: APP_VERSION,
      serverUpdateRequired: false,
    });
    toastManager.add({
      type: "error",
      title: gt`Could not switch bots`,
      description:
        gap?.side === "server"
          ? gt`This environment runs Yunoo ${{ serverVersion: gap.serverVersion }}. Update it to ${{ appVersion: gap.appVersion }} to switch a thread's bot.`
          : (thrownErrorMessage(squashAtomCommandFailure(result), m) ??
            gt`Check the connection and try again.`),
    });
  };
}
