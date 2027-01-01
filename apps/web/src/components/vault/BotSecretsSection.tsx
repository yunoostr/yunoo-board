import { botSecretHolders, secretsOfBot } from "@yunoo/client-runtime/state/bot-secrets";
import { AuthProvidersManageScope, type Bot, type EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";

import { PlusIcon } from "~/icons";
import { useBotSecrets } from "~/state/botSecrets";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { useSecretDialog } from "./SecretDialog";
import { SecretAccess, SecretRow, SecretRowsLoading, SecretsNote } from "./SecretRow";
import { useSecretTeam } from "./useSecretTeam";
import { SecretsDenied, SecretsFailed } from "./VaultSettings";

/** The keys one bot gets, on its settings page. Nothing on a server that keeps none. */
export function BotSecretsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const keeps =
    useServerConfigs().get(props.environmentId)?.environment.capabilities.botSecrets === true;
  return keeps ? <BotSecrets {...props} /> : null;
}

function BotSecrets({
  environmentId,
  bot,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const gt = useGT();
  const view = useBotSecrets(environmentId, true);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const team = useSecretTeam(environmentId);
  const ready = view.kind === "ready" ? view.secrets : null;
  const dialog = useSecretDialog({ environmentId, machine: null, team, secrets: ready });
  const secrets = ready === null ? [] : secretsOfBot(ready, bot.id);
  return (
    <>
      <SettingsSection
        id="bot-keys"
        title={gt`Keys`}
        headerAction={
          canManage && (view.kind === "loading" || ready !== null) ? (
            <Button
              size="sm"
              variant="outline"
              disabled={ready === null}
              onClick={() => dialog.add(bot)}
            >
              <PlusIcon aria-hidden />
              <T>Add key</T>
            </Button>
          ) : null
        }
        description={
          secrets.length === 0
            ? undefined
            : gt`Yunoo gives these keys to ${{ bot: bot.name }}, who can read them.`
        }
      >
        {view.kind === "loading" ? (
          <SecretRowsLoading />
        ) : view.kind === "denied" ? (
          <SecretsDenied />
        ) : view.kind === "failed" ? (
          <SecretsFailed retry={view.retry} />
        ) : secrets.length === 0 ? (
          <SecretsNote>{gt`No keys for ${{ bot: bot.name }}.`}</SecretsNote>
        ) : (
          secrets.map((secret) => (
            <SecretRow
              key={secret.id}
              secret={secret}
              note={
                secret.overriddenFor.includes(bot.id)
                  ? gt`${{ bot: bot.name }} uses the one set on its provider instead.`
                  : undefined
              }
              access={
                botSecretHolders(secret.access).length === 1 ? (
                  <span className="text-xs text-nd-text-muted">{gt`Only ${{ bot: bot.name }}`}</span>
                ) : (
                  <SecretAccess environmentId={environmentId} secret={secret} team={team} />
                )
              }
              onOpen={canManage ? () => dialog.edit(secret) : undefined}
            />
          ))
        )}
      </SettingsSection>
      {dialog.dialog}
    </>
  );
}
