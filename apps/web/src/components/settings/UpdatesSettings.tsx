import type { DesktopUpdateState } from "@yunoo/contracts";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { msg, useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { getDesktopUpdatesBridge, useDesktopUpdateState } from "~/state/desktopUpdates";
import { APP_BASE_NAME } from "../../branding";
import {
  copyManualUpdateCommand,
  manualUpdateText,
  openManualUpdateDownload,
} from "../../desktopUpdate";
import { asManual, type ManualDesktopUpdate } from "../../desktopUpdate.logic";
import { m } from "../../i18n/messages";
import { formatShortTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { AboutVersionTitle } from "./AboutVersionTitle";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings } from "./useScopedSettings";

function useUpdateStatusLine(state: DesktopUpdateState) {
  const resolve = useMessages();
  const { timestampFormat } = useScopedSettings();
  const appName = APP_BASE_NAME;
  switch (state.status) {
    case "disabled":
      switch (state.reason) {
        case "not-packaged":
          return resolve(msg("Updates are off in development builds."));
        case "no-feed":
          return resolve(msg("This build has no update feed."));
        case "unsigned":
          return resolve(msg`Updates need a signed build. Download ${{ appName }} from GitHub.`);
        case "not-in-applications":
          return resolve(msg`Move ${{ appName }} to the Applications folder to get updates.`);
        case "read-only":
          return resolve(
            msg`${{ appName }} cannot update itself here. Move it to the Applications folder.`,
          );
        case "unsupported-install":
          return resolve(
            msg`Updates are not available for this install. Download ${{ appName }} from GitHub.`,
          );
      }
    case "checking":
      return resolve(msg("Checking for updates…"));
    case "available": {
      const manual = asManual(state);
      if (manual !== null) {
        const text = manualUpdateText(manual, resolve);
        return `${text.title}. ${text.description}`;
      }
      return resolve(msg`Downloading ${{ appName }} ${{ version: state.version }}…`);
    }
    case "downloading":
      return resolve(
        msg`Downloading ${{ appName }} ${{ version: state.version }}… ${{ percent: String(state.percent) }}%`,
      );
    case "downloaded":
      return resolve(msg`${{ appName }} ${{ version: state.version }} is ready.`);
    case "error":
      return state.message.endsWith(".")
        ? resolve(msg`Could not check for updates: ${{ message: state.message }}`)
        : resolve(msg`Could not check for updates: ${{ message: state.message }}.`);
    case "idle":
      return state.lastCheckedAt === null
        ? resolve(msg`${{ appName }} is up to date.`)
        : resolve(
            msg`${{ appName }} is up to date. Last checked ${{ time: formatShortTimestamp(state.lastCheckedAt, timestampFormat) }}.`,
          );
  }
}

function reportFailure(title: string, error: unknown) {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description:
        error instanceof Error ? (thrownErrorMessage(error, m) ?? error.message) : undefined,
    }),
  );
}

export function UpdatesSettings() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const state = useDesktopUpdateState();
  const bridge = getDesktopUpdatesBridge();
  if (!bridge || !state) return null;

  const checking = state.status === "checking";
  const manual = asManual(state);
  return (
    <SettingsSection id="updates" title={gt`Updates`}>
      <UpdatesVersionRow
        state={state}
        control={
          manual !== null ? (
            <ManualUpdateButtons update={manual} />
          ) : state.status === "downloaded" ? (
            <Button
              size="sm"
              onClick={() =>
                void bridge
                  .install(state.version)
                  .catch((error: unknown) => reportFailure(gt`Could not restart to update`, error))
              }
            >
              {gt`Restart to update`}
            </Button>
          ) : state.status === "disabled" && state.reason === "not-in-applications" ? (
            <Button
              size="sm"
              onClick={() =>
                void bridge
                  .moveToApplications()
                  .catch((error: unknown) =>
                    reportFailure(gt`Could not move to Applications`, error),
                  )
              }
            >
              {gt`Move to Applications`}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={checking || state.status === "disabled"}
              onClick={() =>
                void bridge
                  .check()
                  .catch((error: unknown) => reportFailure(gt`Could not check for updates`, error))
              }
            >
              {checking ? gt`Checking…` : gt`Check for Updates`}
            </Button>
          )
        }
      />
      <SettingsRow
        {...setting("update-auto-check")}
        description={gt`Yunoo asks GitHub for a new version at launch and every 4 hours. The request carries no identifier.`}
        control={
          <Switch
            checked={state.autoCheck}
            onCheckedChange={(checked) =>
              void bridge
                .setAutoCheck(checked)
                .catch((error: unknown) => reportFailure(gt`Could not change the setting`, error))
            }
            aria-label={gt`Check for updates automatically`}
          />
        }
      />
    </SettingsSection>
  );
}

function UpdatesVersionRow(props: {
  readonly state: DesktopUpdateState;
  readonly control: ReactNode;
}) {
  const setting = useSearchableSetting();
  const status = useUpdateStatusLine(props.state);
  return (
    <SettingsRow
      id={setting("app-version").id}
      title={<AboutVersionTitle />}
      description={status}
      control={props.control}
    />
  );
}

function ManualUpdateButtons(props: { readonly update: ManualDesktopUpdate }) {
  const resolve = useMessages();
  const gt = useGT();
  const { manualInstall } = props.update;
  return (
    <div className="flex gap-2">
      <Button size="sm" onClick={() => openManualUpdateDownload(props.update)}>
        {manualUpdateText(props.update, resolve).download}
      </Button>
      {manualInstall.kind === "deb" ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => copyManualUpdateCommand(manualInstall.command)}
        >
          {gt`Copy command`}
        </Button>
      ) : null}
    </div>
  );
}
