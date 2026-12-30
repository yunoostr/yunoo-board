import type { EnvironmentAppTrouble } from "@yunoo/client-runtime/state/appTroubles";
import { useGT, useLocale } from "gt-react";
import { UnplugIcon } from "lucide-react";

import { AppEntryPoints } from "../../atelier/apps/appEntryPoints";
import { PauseActions, Reconnect, useTroubleText } from "../../inbox/AppTroubleInbox";
import { RequestOutcome } from "../requests/RequestCard";
import { RequestIcon } from "./RequestIcon";
import { RequestFrom, RequestPage, RequestTitle } from "./RequestPage";

const NOTHING = () => {};

/** What stops the bots' apps, what goes on, and the way out of it. */
export function AppTroubleRequest(props: {
  readonly entry: EnvironmentAppTrouble;
  readonly showEnvironment: boolean;
  readonly closed: boolean;
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { environmentId, item } = props.entry;
  const text = useTroubleText(props.entry);
  const date = new Date(item.createdAt).toLocaleDateString(locale, {
    day: "numeric",
    month: "long",
  });
  return (
    <RequestPage>
      <RequestFrom
        picture={<RequestIcon icon={UnplugIcon} size="large" />}
        name={text.about}
        environmentId={props.showEnvironment ? environmentId : null}
      >
        {gt`Seen on ${{ date }}.`}
      </RequestFrom>
      <RequestTitle>{text.title}</RequestTitle>
      <div className="mt-1 flex flex-col gap-2 text-nd-text-muted">
        <p>{text.effect}</p>
        {item.kind === "pause" ? (
          <>
            <p>{gt`What Yunoo connects itself goes on: Linear, GitHub and Jira do not use Composio.`}</p>
            <p>{gt`Your apps start again once your plan has calls: at its next renewal, or if you change it. Composio does not give the date.`}</p>
          </>
        ) : item.lost.bots.length > 0 ? (
          <p>{gt`They keep their access for when it is connected again.`}</p>
        ) : null}
      </div>
      {props.closed ? (
        <RequestOutcome>{gt`This is settled: there is nothing left to do.`}</RequestOutcome>
      ) : (
        <div className="mt-4 flex flex-col gap-3">
          {item.kind === "pause" ? (
            <PauseActions environmentId={environmentId} at={item.pause.at} onSent={props.onSent} />
          ) : (
            <AppEntryPoints environmentId={environmentId} accounts={[]} refreshAccounts={NOTHING}>
              <Reconnect environmentId={environmentId} lost={item.lost} />
            </AppEntryPoints>
          )}
        </div>
      )}
    </RequestPage>
  );
}
