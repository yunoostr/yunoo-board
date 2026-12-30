import { useNavigate } from "@tanstack/react-router";
import { T } from "gt-react";

import type { AppHistorySearch } from "../../atelier/apps/appHistory.logic";
import { HistoryBody } from "../../atelier/apps/AppHistoryPage";
import { useAppsShown, useAtelierApps } from "../../atelier/apps/useAtelierApps";
import { useAtelierPage } from "../../atelier/useAtelierPage";
import { AtelierFrame, AtelierNote, BackToAtelier } from "./AtelierFrame";

/** What every bot did in the apps, in the new design's Atelier. */
export function NewAppHistoryPage({ search }: { readonly search: AppHistorySearch }) {
  const navigate = useNavigate();
  const page = useAtelierPage({ env: search.env }, false);
  const { answered, environmentId, keepsHistory } = page;
  const shown = useAppsShown(environmentId);
  const view = useAtelierApps(shown && keepsHistory ? environmentId : null);
  const open = (next: AppHistorySearch) =>
    void navigate({ to: "/atelier/history", search: next, replace: true });
  return (
    <AtelierFrame page={page} onEnvironment={(env) => open({ env })}>
      <BackToAtelier search={environmentId === null ? {} : { env: environmentId }} />
      {environmentId === null ? (
        <AtelierNote>
          <T>No computer is connected.</T>
        </AtelierNote>
      ) : !answered ? null : !shown ? (
        <AtelierNote>
          <T>This computer does not show apps.</T>
        </AtelierNote>
      ) : !keepsHistory ? (
        <AtelierNote>
          <T>Yunoo on this computer is too old to keep a history of apps. Update it first.</T>
        </AtelierNote>
      ) : (
        <HistoryBody
          key={environmentId}
          environmentId={environmentId}
          search={search}
          onSearch={open}
          view={view}
        />
      )}
    </AtelierFrame>
  );
}
