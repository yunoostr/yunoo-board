import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";

import { useCreateBot, usePrimaryBots } from "~/state/bots";
import { Button } from "../ui/button";
import { BotAvatar } from "../sidebar/SidebarBotsSection";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";

export function BotsSettings() {
  const gt = useGT();
  const { environmentId, bots } = usePrimaryBots();
  const createBot = useCreateBot();
  return (
    <SettingsPageContainer className="gap-6">
      <SettingsSection
        id="bots"
        title={gt`Bots`}
        headerAction={
          <Button size="sm" disabled={createBot === null} onClick={() => void createBot?.()}>
            <PlusIcon />
            {gt`New bot`}
          </Button>
        }
      >
        {bots.length === 0 ? (
          <p className="px-3 py-2 text-sm text-muted-foreground sm:px-4">{gt`No bots yet`}</p>
        ) : (
          bots.map((bot) => (
            <SettingsRow
              key={bot.id}
              data-testid={`settings-bot-${bot.id}`}
              title={
                <span className="flex items-center gap-2">
                  <BotAvatar environmentId={environmentId} bot={bot} className="size-6" />
                  {bot.name}
                </span>
              }
              description={bot.role === "" ? undefined : bot.role}
              control={
                <Button
                  size="sm"
                  variant="outline"
                  render={<Link to="/settings/bots/$botId" params={{ botId: bot.id }} />}
                >
                  {gt`Edit`}
                </Button>
              }
            />
          ))
        )}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
