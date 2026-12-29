import { Link } from "@tanstack/react-router";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { T } from "gt-react";
import { ArrowRightIcon } from "lucide-react";

import { appEnvironment } from "~/state/apps";
import { useEnvironmentQuery } from "~/state/query";
import { AppHistoryLines } from "./AppHistoryLines";
import type { AtelierApp } from "./atelierApps.logic";
import { useAppHistory } from "./useAppHistory";
import { useKeepsAppHistory } from "./useAppsCut";

const SHOWN = 3;

interface SectionProps {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly bots: ReadonlyArray<Bot>;
}

function LatestCalls({ app, bots, environmentId }: SectionProps) {
  const { failed, lines } = useAppHistory(environmentId, { app: app.slug, limit: SHOWN });
  // What the app can do is above, and takes its height once it is read: this comes with it.
  const above = useEnvironmentQuery(
    appEnvironment.actions({ environmentId, input: { app: app.slug } }),
  );
  if (above.data === null && above.error === null) return null;
  // Bots may have used an app that is no longer connected; one never used has nothing to say.
  if (app.connection === null && (lines === null || lines.calls.length === 0)) return null;
  return (
    <section>
      <div className="mb-3 flex items-baseline gap-3">
        <h2 className="flex-1 text-base font-semibold">
          <T>What your bots did</T>
        </h2>
        <Link
          to="/atelier/history"
          search={{ env: environmentId, app: app.slug }}
          className="inline-flex items-center gap-1 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <T>Whole history</T>
          <ArrowRightIcon aria-hidden className="size-3.5" />
        </Link>
      </div>
      {lines === null ? (
        <p className="text-sm text-muted-foreground">
          {failed ? <T>The history could not be read.</T> : <T>Reading the history…</T>}
        </p>
      ) : lines.calls.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>Nothing in the history for this app.</T>
        </p>
      ) : (
        <AppHistoryLines
          heading="h3"
          environmentId={environmentId}
          calls={lines.calls}
          bots={bots}
          logos={null}
        />
      )}
    </section>
  );
}

/** The latest lines of an app's history, on its page. */
export function AppHistorySection(props: SectionProps) {
  return useKeepsAppHistory(props.environmentId) ? <LatestCalls {...props} /> : null;
}
