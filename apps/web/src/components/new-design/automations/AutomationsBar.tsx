import { useNavigate, useParams } from "@tanstack/react-router";
import { isServerInOpenSpace } from "@yunoo/client-runtime/state/open-space";
import type { EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { SearchIcon, XIcon } from "lucide-react";
import { Suspense, useEffect, useState } from "react";

import { useDisconnectedEnvironments } from "~/state/bots";
import { useSpaceView } from "~/state/spaces";
import { AutomationWithBot, CreateMenu, MachineFilter } from "../../automations/AutomationsPage";
import { useListedAutomations } from "../../automations/automationsListed";
import { AutomationsUnread } from "../../automations/AutomationsUnread";
import { PauseAll } from "../../automations/AutomationsPauseAll";
import { Button } from "../../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { FrameTools, FrameTopRow } from "../appFrameSlots";
import { RowTab, TabRow } from "../TabRow";
import { AutomationsList, groupsOf, useShownAutomations } from "./AutomationsList";
import { useAutomationsView } from "./automationsView";

/**
 * What stays around every page of the automations: their list in the bar, and in the top row what
 * to show of it, the pause of all and the way to make one.
 */
export function AutomationsBar() {
  const gt = useGT();
  const navigate = useNavigate();
  const { machines: chosen, query, show } = useAutomationsView();
  const listed = useShownAutomations();
  // The count of a tab is what it opens, whichever is open.
  const all = useListedAutomations({
    show: "all",
    machines: chosen,
    query: query ?? "",
    only: null,
  });
  const groups = groupsOf(all.shown);
  const view = useSpaceView();
  const disconnected = useDisconnectedEnvironments();
  // With no machine to read them from, having none of them is not known: no count, no empty list.
  const away =
    listed.places.length > 0
      ? []
      : disconnected.filter(({ environmentId: id }) => isServerInOpenSpace(view, id));
  const isAway = away.length > 0;
  /** The machine whose bot is asked for an automation, while that window is open. */
  const [asking, setAsking] = useState<EnvironmentId | null>(null);
  const { automationId, environmentId } = useParams({ strict: false });
  const { entries, environments, everywhere, isSeveral, labelOf, machines, places } = listed;
  const toPause =
    everywhere?.machines ?? places.filter((id) => machines.length === 0 || machines.includes(id));
  const isListed = entries.some(({ automation }) => automation.id === automationId);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the page opens on the last automation its address had
  useEffect(() => {
    if (!isListed || automationId === undefined || environmentId === undefined) return;
    useAutomationsView.setState({ last: { environmentId, automationId } });
  }, [automationId, environmentId, isListed]);
  const isEmpty =
    listed.shown.length + listed.code.length + listed.toReview.length + listed.withFiles.length ===
    0;
  return (
    <>
      <FrameTopRow>
        <div className="flex h-full min-w-0 items-center overflow-x-auto text-sm [scrollbar-width:none] [--text-sm:var(--text-nd-control)] *:w-max *:shrink-0">
          <TabRow
            value={show}
            onValueChange={(next) => useAutomationsView.setState({ show: next })}
            label={gt`Automations to show`}
          >
            <RowTab value="all">{gt({ context: "every automation" })`All`}</RowTab>
            <RowTab
              value="active"
              count={isAway ? undefined : groups.active.length + all.code.length}
            >
              {gt({ context: "automations that are on" })`Active`}
            </RowTab>
            <RowTab value="paused" count={isAway ? undefined : groups.paused.length}>
              {gt({ context: "automations that are paused" })`Paused`}
            </RowTab>
          </TabRow>
        </div>
      </FrameTopRow>
      <FrameTools>
        <div className="flex items-center gap-1 [--text-base:var(--text-nd-control)] [--text-sm:var(--text-nd-control)]">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={gt`Search an automation`}
            aria-pressed={query !== null}
            onClick={() => useAutomationsView.setState({ query: query === null ? "" : null })}
          >
            <SearchIcon />
          </Button>
          <MachineFilter
            environments={places.map((id) => ({ id, label: labelOf(id) }))}
            shown={machines}
            isSmall
            onChange={(next) => useAutomationsView.setState({ machines: next })}
          />
          <PauseAll
            machines={toPause.map((id) => ({
              id,
              label: labelOf(id),
              hasCode: listed.everyCode.some(
                (each) => each.environmentId === id && each.workflows.length > 0,
              ),
            }))}
            entries={listed.everyEntry}
            isSeveral={
              everywhere === null
                ? isSeveral
                : everywhere.machines.length + everywhere.away.length > 1
            }
            away={everywhere?.away ?? []}
            isIcon
          />
          <CreateMenu
            environments={environments.map((id) => ({ id, label: labelOf(id) }))}
            onAskBot={setAsking}
            onTemplates={() => void navigate({ to: "/automations", search: { templates: true } })}
          />
        </div>
      </FrameTools>
      {query === null ? null : (
        <InputGroup className="mb-1">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            // Opened by its button: what is typed next goes there.
            autoFocus
            aria-label={gt`Search an automation`}
            placeholder={gt`Search an automation`}
            value={query}
            onChange={(event) => useAutomationsView.setState({ query: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              // The page's own Escape closes a panel: this one closes the search only.
              event.stopPropagation();
              useAutomationsView.setState({ query: null });
            }}
          />
          <InputGroupAddon align="inline-end">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={gt`Close the search`}
              onClick={() => useAutomationsView.setState({ query: null })}
            >
              <XIcon />
            </Button>
          </InputGroupAddon>
        </InputGroup>
      )}
      {listed.unread
        .filter((each) => machines.length === 0 || machines.includes(each.environmentId))
        .map((each) => (
          <AutomationsUnread
            key={each.environmentId}
            {...each}
            machine={isSeveral ? labelOf(each.environmentId) : undefined}
          />
        ))}
      <AutomationsList listed={listed} />
      {!isEmpty || listed.unread.length > 0 ? null : (
        <p role="status" className="px-2.5 py-2 text-nd-text-muted">
          {isAway ? (
            away.map(({ environmentId: id, label }) => (
              <span key={id} className="block">{gt`${{ label }} is disconnected.`}</span>
            ))
          ) : !listed.loaded || !listed.isCodeRead ? (
            <T>Reading the automations…</T>
          ) : entries.length === 0 && !listed.hasCode && listed.proposals.length === 0 ? (
            <T>Nothing runs yet</T>
          ) : (
            <T>No automation matches.</T>
          )}
        </p>
      )}
      {asking === null ? null : (
        <Suspense fallback={null}>
          <AutomationWithBot environmentId={asking} onClose={() => setAsking(null)} />
        </Suspense>
      )}
    </>
  );
}
