import { resolveEnvironmentMachineKind } from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";

import { useEnvironmentBots } from "~/state/bots";
import { Button } from "../ui/button";
import { BotsEmptyState } from "../bots/BotsEmptyState";
import { DisconnectedEnvironmentNotes } from "../bots/BotEnvironment";
import { StillBotAvatar } from "../bots/BotAvatar";
import { EnvironmentRow } from "./EnvironmentRow";
import { useSettingsScope } from "./SettingsScopeContext";
import { settingsScopeEnvironmentLabels } from "./settingsScopeAxis";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";

export function BotsSettings() {
  const gt = useGT();
  const { scope, environments, connectedEnvironments } = useSettingsScope();
  const { entries, answered } = useEnvironmentBots();
  const shown = entries.filter((entry) => scope.environmentIds.includes(entry.environmentId));
  // Wait for the environments of this scope only: another one may be slow or offline.
  const loaded =
    connectedEnvironments.length > 0 &&
    connectedEnvironments.every(({ environmentId }) => answered.includes(environmentId));
  const grouped = environments.length > 1;
  // One environment in the scope: New bot opens on it. With a single environment overall that is
  // also its default, so nothing changes.
  const newBotEnvironment = scope.environmentIds.length === 1 ? scope.environmentIds[0] : undefined;

  const botRow = ({ environmentId, bot }: (typeof shown)[number]) => (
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
  );

  return (
    <SettingsPageContainer className="gap-6">
      <DisconnectedEnvironmentNotes only={scope.environmentIds} className="px-3 sm:px-4" />
      {/* Nothing to list while every environment of the scope is down: the notes say why. */}
      {connectedEnvironments.length === 0 && scope.kind !== "unavailable" ? null : (
        <SettingsSection
          id="bots"
          title={gt`Bots`}
          headerAction={
            <Button
              size="sm"
              render={
                <Link
                  to="/bots/new"
                  search={newBotEnvironment === undefined ? {} : { environment: newBotEnvironment }}
                />
              }
            >
              <PlusIcon />
              {gt`New bot`}
            </Button>
          }
        >
          {scope.kind === "unavailable" ? (
            <SettingsRow title={scope.message} />
          ) : loaded && shown.length === 0 ? (
            <BotsEmptyState />
          ) : grouped ? (
            environments.map((environment) => {
              const group = shown.filter(
                (entry) => entry.environmentId === environment.environmentId,
              );
              if (group.length === 0) return null;
              const { primary, secondary } = settingsScopeEnvironmentLabels(
                environment,
                environments,
              );
              return (
                <div
                  key={environment.environmentId}
                  data-testid={`settings-bots-${environment.environmentId}`}
                  className="divide-y divide-border/50 [&_[data-slot=settings-row]]:rounded-none"
                >
                  <EnvironmentRow
                    kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                    label={primary}
                    subtitle={secondary}
                  />
                  {group.map(botRow)}
                </div>
              );
            })
          ) : (
            shown.map(botRow)
          )}
        </SettingsSection>
      )}
    </SettingsPageContainer>
  );
}
