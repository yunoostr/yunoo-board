import { useAtomValue } from "@effect/atom-react";
import {
  type BotTask,
  botsWaitedOn,
  isWaiting,
  taskStatusThread,
} from "@yunoo/client-runtime/state/botStatus";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type { BotMessage } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";

import { botEnvironmentsAtom } from "../../state/bot-directory";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { botMailEnvironment } from "../../state/bot-mail";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { botTaskList, botThreadGroupKey } from "./bot-page.logic";

const NO_MAIL: ReadonlyArray<BotMessage> = [];
const NO_BOTS: ReadonlyArray<ShownBot> = [];
const NO_CHOICES: Readonly<Record<string, boolean>> = {};

/**
 * `botTaskList` for one bot: which groups are open is kept between launches, and shared by the
 * bot's page and its sheet.
 */
export function useBotTaskList(
  { environmentId, bot }: Pick<DirectoryBot, "environmentId" | "bot">,
  tasks: ReadonlyArray<BotTask>,
  limit: number,
) {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferences);
  const openGroups = (loaded ? preferences.value.botThreadGroupsOpen : undefined) ?? NO_CHOICES;
  // Only a group's count needs the mail: a thread that waits for another bot is not done.
  const grouped = tasks.some(({ thread }) => thread.group);
  const mail =
    useEnvironmentQuery(grouped ? botMailEnvironment.list({ environmentId, input: {} }) : null)
      .data ?? NO_MAIL;
  const team =
    useAtomValue(botEnvironmentsAtom).find((entry) => entry.environmentId === environmentId)
      ?.bots ?? NO_BOTS;
  const list = botTaskList({
    tasks,
    waitsOnBot: (task) => {
      const thread = taskStatusThread(task);
      return isWaiting(thread, botsWaitedOn(mail, team, thread.id));
    },
    keyOf: (groupId) => botThreadGroupKey(environmentId, bot.id, groupId),
    openGroups,
    limit,
  });
  const setGroupOpen = (key: string, open: boolean) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        botThreadGroupsOpen: { ...current.botThreadGroupsOpen, [key]: open },
      }),
    });
  };
  return { ...list, setGroupOpen };
}
