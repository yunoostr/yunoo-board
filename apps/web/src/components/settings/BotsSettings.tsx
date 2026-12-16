import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";

import { useEnvironmentBots } from "~/state/bots";
import { Button } from "../ui/button";
import { BotsEmptyState } from "../bots/BotsEmptyState";
import { StillBotAvatar } from "../bots/BotAvatar";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";

export function BotsSettings() {
  const gt = useGT();
  const { entries, loaded } = useEnvironmentBots();
  return (
    <SettingsPageContainer className="gap-6">
      <SettingsSection
        id="bots"
        title={gt`Bots`}
        headerAction={
          <Button size="sm" render={<Link to="/bots/new" />}>
            <PlusIcon />
            {gt`New bot`}
          </Button>
        }
      >
        {loaded && entries.length === 0 ? (
          <BotsEmptyState />
        ) : (
          entries.map(({ environmentId, bot }) => (
            <SettingsRow
              key={`${environmentId}:${bot.id}`}
              data-testid={`settings-bot-${bot.id}`}
              title={
                <span className="flex items-center gap-2">
                  <StillBotAvatar environmentId={environmentId} bot={bot} size={24} />
                  {bot.name}
                </span>
              }
              description={bot.role === "" ? undefined : bot.role}
              control={
                <Button
                  size="sm"
                  variant="outline"
                  render={
                    <Link
                      to="/settings/bots/$environmentId/$botId"
                      params={{ environmentId, botId: bot.id }}
                    />
                  }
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
