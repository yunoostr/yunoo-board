import { Navigate } from "@tanstack/react-router";
import { pausedTogetherIn } from "@yunoo/client-runtime/state/automations";
import { T, useGT } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";

import { useMediaQuery } from "~/hooks/useMediaQuery";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { AutomationsOff } from "../../automations/AutomationsOff";
import { type AutomationsSearch, useCreate } from "../../automations/AutomationsPage";
import { PausedTogether } from "../../automations/AutomationsPauseAll";
import { AutomationsUnread } from "../../automations/AutomationsUnread";
import { AutomationTemplates } from "../../automations/automationTemplates";
import { CodeWorkflowsNotice } from "../../automations/CodeWorkflowRows";
import { Button } from "../../ui/button";
import { SidebarInset } from "../../ui/sidebar";
import { PageColumn } from "../Page";
import { useOnlyHereText } from "../spaces/EmptySpace";
import { AutomationsList, groupsOf, useShownAutomations } from "./AutomationsList";
import { useAutomationsView } from "./automationsView";

/**
 * The page of the automations while none is open: what its owner has to know of all of them, and
 * what to start from. With nothing to say, it opens the last one that was open, or the first.
 */
export function AutomationsHome(props: { readonly search: AutomationsSearch }) {
  const gt = useGT();
  const { env, id, templates } = props.search;
  const wide = useMediaQuery("md");
  const listed = useShownAutomations();
  const { deleted, last } = useAutomationsView();
  const build = useCreate();
  const onlyHere = useOnlyHereText();
  const { entries, environments, hasCode, home, isSeveral, labelOf, loaded, off, services } =
    listed;
  const { everywhere, machines, stopped, unread } = listed;
  const inView = (environmentId: (typeof environments)[number]) =>
    machines.length === 0 || machines.includes(environmentId);
  const pausedOn = (everywhere?.machines ?? environments).map((id) => ({
    id,
    label: labelOf(id),
    count: pausedTogetherIn(
      listed.everyEntry.flatMap((entry) => (entry.environmentId === id ? [entry.automation] : [])),
    ),
  }));
  const codeNotices = listed.codeOf.filter(
    ({ hasFileProblem, state }) => state === "unread" || hasFileProblem,
  );
  const hasNotice =
    off.length + unread.length + stopped.length + codeNotices.length > 0 ||
    pausedOn.some(({ count }) => count > 0);

  // The inbox links to one automation: two may share a name.
  if (id !== undefined && env !== undefined) {
    return (
      <Navigate
        to="/automations/$environmentId/$automationId"
        params={{ environmentId: env, automationId: id }}
        replace
      />
    );
  }
  const left = entries.filter(({ automation }) => !deleted.includes(automation.id));
  const { active, drafts, paused } = groupsOf(left);
  const first =
    left.find(
      (entry) =>
        entry.automation.id === last?.automationId && entry.environmentId === last.environmentId,
    ) ??
    active[0] ??
    paused[0] ??
    drafts[0];
  if (wide && templates !== true && loaded && !hasNotice && first !== undefined) {
    return (
      <Navigate
        to="/automations/$environmentId/$automationId"
        params={{ environmentId: first.environmentId, automationId: first.automation.id }}
        replace
      />
    );
  }
  const isNew = loaded && listed.isCodeRead && entries.length === 0 && !hasCode;
  const isHomeRead = home !== undefined && loaded && !listed.isHomeUnread;
  return (
    <SidebarInset
      {...workspaceAreaProps("automations", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="@container min-h-0 flex-1 overflow-y-auto text-nd-body text-nd-text [--text-base:var(--text-nd-body)] [--text-sm:var(--text-nd-body)]">
        <PageColumn>
          <div className="flex flex-col gap-6">
            {off.filter(inView).map((environmentId) => (
              <AutomationsOff
                key={environmentId}
                environmentId={environmentId}
                machine={isSeveral ? labelOf(environmentId) : undefined}
              />
            ))}
            {everywhere === null ? (
              pausedOn
                .filter(({ id }) => inView(id))
                .map((each) => (
                  <PausedTogether
                    key={each.id}
                    machines={[each]}
                    machine={isSeveral ? each.label : undefined}
                  />
                ))
            ) : (
              <PausedTogether machines={pausedOn} machine={undefined} />
            )}
            {unread
              .filter(({ environmentId }) => inView(environmentId))
              .map((each) => (
                <AutomationsUnread
                  key={each.environmentId}
                  {...each}
                  machine={isSeveral ? labelOf(each.environmentId) : undefined}
                />
              ))}
            {stopped.map((environmentId) => (
              <p
                key={environmentId}
                role="status"
                className="flex items-center gap-1.5 text-warning-foreground"
              >
                <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
                {environments.length > 1
                  ? gt`Automations are stopped for now on ${{ machine: labelOf(environmentId) }}. Yunoo tries again by itself.`
                  : gt`Automations are stopped for now. Yunoo tries again by itself.`}
              </p>
            ))}
            {codeNotices.map((from) => (
              <CodeWorkflowsNotice
                key={from.environmentId}
                from={from}
                label={labelOf(from.environmentId)}
              />
            ))}
            {/* In a narrow window the bar is closed: the list is the page. */}
            {wide ? null : (
              <div>
                <AutomationsList listed={listed} />
              </div>
            )}
            {environments.length === 0 && off.length === 0 && listed.isCodeRead && !hasCode ? (
              <p className="text-nd-text-muted">
                <T>No machine is connected.</T>
              </p>
            ) : null}
            {!isNew || home === undefined || unread.length > 0 ? null : (
              <div className="flex items-center gap-4">
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold">
                    <T>Nothing runs yet</T>
                  </h2>
                  <p className="text-nd-text-muted">
                    {onlyHere === null ? null : <>{onlyHere} </>}
                    <T>Start from a template below, or build your own step by step.</T>
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={() => void build(home)}>
                  <T>Build it myself</T>
                </Button>
              </div>
            )}
            {isHomeRead ? (
              <AutomationTemplates
                environmentId={home}
                services={services.get(home) ?? {}}
                onOpen={(name, graph) => void build(home, { name, graph })}
              />
            ) : null}
          </div>
        </PageColumn>
      </div>
    </SidebarInset>
  );
}
