import { AuthProvidersManageScope } from "@yunoo/contracts";
import { T, useGT } from "gt-react";

import { APP_VERSION } from "~/branding";
import { PlusIcon, VaultIcon } from "~/icons";
import { useBotSecrets } from "~/state/botSecrets";
import { type EnvironmentPresentation, useEnvironments } from "~/state/environments";
import { useEnvironmentScope, useEnvironmentSessionAnswered } from "~/state/session";
import { ServerUpdateButton } from "../settings/ServerUpdateButton";
import { settingsScopeEnvironmentLabel } from "../settings/settingsScopeAxis";
import { SettingsPageContainer, SettingsSection } from "../settings/settingsLayout";
import { keepsBotSecrets } from "../settings/useAvailableSettingsSearchItems";
import { Button } from "../ui/button";
import { useSecretDialog } from "./SecretDialog";
import { SecretAccess, SecretRow, SecretRowsLoading, SecretsNote } from "./SecretRow";
import { useSecretTeam } from "./useSecretTeam";

// The search result opens the page on its first section.
const SECTION_ID = "vault";

/** The keys the owner keeps for bots, one list for each environment. */
export function VaultSettingsPanel() {
  const environments = useEnvironments().environments.filter(({ entry }) => entry.enabled);
  return (
    <SettingsPageContainer>
      {environments.map((environment, index) => (
        <EnvironmentSecrets
          key={environment.environmentId}
          environment={environment}
          machine={
            environments.length > 1
              ? settingsScopeEnvironmentLabel(environment, environments)
              : null
          }
          first={index === 0}
        />
      ))}
    </SettingsPageContainer>
  );
}

type Standing = "starting" | "away" | "too-old" | "here";

function standingOf(environment: EnvironmentPresentation): Standing {
  const { phase } = environment.connection;
  if (phase === "available" || phase === "connecting") return "starting";
  if (phase !== "connected") return "away";
  if (environment.serverConfig === null) return "starting";
  return keepsBotSecrets(environment) ? "here" : "too-old";
}

function EnvironmentSecrets({
  environment,
  machine,
  first,
}: {
  readonly environment: EnvironmentPresentation;
  /** Names the environment when the page lists several. */
  readonly machine: string | null;
  readonly first: boolean;
}) {
  const gt = useGT();
  const { environmentId } = environment;
  const standing = standingOf(environment);
  const view = useBotSecrets(environmentId, standing === "here");
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const rightsKnown = useEnvironmentSessionAnswered(environmentId);
  const team = useSecretTeam(environmentId);
  const ready = standing === "here" && view.kind === "ready" ? view.secrets : null;
  const dialog = useSecretDialog({ environmentId, machine, team, secrets: ready });
  const loading = standing === "starting" || (standing === "here" && view.kind === "loading");
  const empty = ready !== null && ready.length === 0;
  const purpose = gt`Save a key once, then choose which bots get it.`;
  const addButton = (
    <Button size="sm" disabled={ready === null || !canManage} onClick={() => dialog.add()}>
      <PlusIcon aria-hidden />
      <T>Add key</T>
    </Button>
  );
  return (
    <>
      <SettingsSection
        {...(first ? { id: SECTION_ID } : {})}
        title={machine ?? gt`Keys`}
        // One empty card says it all by itself.
        hideTitle={machine === null && empty}
        // There from the start, so the list does not move when the keys come.
        headerAction={
          (loading || (ready !== null && !empty)) && (canManage || !rightsKnown) ? addButton : null
        }
        description={first && !empty ? purpose : undefined}
      >
        {loading ? (
          <SecretRowsLoading />
        ) : standing === "away" ? (
          <SecretsNote>
            <T>Not connected. Its keys show when it is back.</T>
          </SecretsNote>
        ) : standing === "too-old" ? (
          <SecretsNote
            action={
              <ServerUpdateButton
                environmentId={environmentId}
                host={environment.label}
                targetVersion={APP_VERSION}
              />
            }
          >
            <T>This server needs an update to keep keys.</T>
          </SecretsNote>
        ) : view.kind === "denied" ? (
          <SecretsDenied />
        ) : view.kind === "failed" ? (
          <SecretsFailed retry={view.retry} />
        ) : empty ? (
          <div className="flex flex-col items-center gap-3.5 px-6 pt-11 pb-12 text-center">
            <VaultIcon aria-hidden className="size-6 text-nd-text-muted" />
            <div className="grid gap-0.5 pb-0.5">
              <p className="font-medium text-nd-text">
                <T>No keys yet</T>
              </p>
              <p className="text-xs leading-4.5 text-nd-text-muted">{purpose}</p>
            </div>
            {canManage ? addButton : null}
          </div>
        ) : (
          ready?.map((secret) => (
            <SecretRow
              key={secret.id}
              secret={secret}
              access={<SecretAccess environmentId={environmentId} secret={secret} team={team} />}
              onOpen={canManage ? () => dialog.edit(secret) : undefined}
            />
          ))
        )}
      </SettingsSection>
      {dialog.dialog}
    </>
  );
}

/** In the words the apps of a bot use. */
export function SecretsDenied() {
  return (
    <SecretsNote>
      <T>This device is not allowed to see the keys of your bots.</T>
    </SecretsNote>
  );
}

/** The list did not come: it is not an empty one. */
export function SecretsFailed({ retry }: { readonly retry: () => void }) {
  return (
    <SecretsNote
      action={
        <Button size="sm" variant="outline" onClick={retry}>
          <T>Try again</T>
        </Button>
      }
    >
      <T>This server cannot read its keys right now.</T>
    </SecretsNote>
  );
}
