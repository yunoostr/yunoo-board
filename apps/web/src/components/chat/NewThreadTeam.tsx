import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { scopeProjectRef } from "@yunoo/client-runtime/environment";
import { isInOpenSpace, spaceRefOfBot } from "@yunoo/client-runtime/state/open-space";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { BotIcon, EllipsisIcon } from "lucide-react";
import { useState } from "react";

import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useProject } from "~/state/entities";
import { useBotLayouts, useBotsOf } from "~/state/bots";
import { useSpaceView } from "~/state/spaces";
import { BotFace } from "../bots/BotFace";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import { useDraftBot } from "./ComposerBotPicker";
import { DraftGroupName, useIsTriageDraft } from "./DraftHeroHeadline";
import { teamRow } from "./newThreadTeam.logic";
import { useNewComposerLayout } from "./useNewComposerLayout";

const NO_BOT = "";

const PLACE_CLASS =
  "relative grid aspect-square min-w-0 max-w-18 flex-1 cursor-pointer place-items-center rounded-2xl border border-transparent text-nd-text-muted outline-none hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-pressed:border-nd-line-selected data-pressed:bg-nd-selected-in-panel data-popup-open:bg-nd-hover";

interface TeamItem {
  readonly value: string;
  readonly label: string;
  readonly bot: Bot | null;
}

/**
 * Whether a new thread shows the team over its message field. Without a project yet, or for a
 * problem report, the heading keeps that place.
 */
export function useShowsNewThreadTeam(draftId: DraftId | null): boolean {
  const newLayout = useNewComposerLayout();
  const draft = useComposerDraftStore((store) =>
    draftId === null ? null : store.getDraftThread(draftId),
  );
  const project = useProject(draft && scopeProjectRef(draft.environmentId, draft.projectId));
  const isTriageDraft = useIsTriageDraft(draftId);
  return newLayout && project !== null && !(isTriageDraft && project.isScratch === true);
}

/** The bots in the owner's order; null until both the bots and that order are known. */
function useTeam(environmentId: EnvironmentId): ReadonlyArray<Bot> | null {
  const { bots, loaded } = useBotsOf(environmentId);
  const layout = useBotLayouts().find((entry) => entry.environmentId === environmentId);
  if (!loaded || (bots.length > 0 && (layout === undefined || layout.status === "loading"))) {
    return null;
  }
  if (layout === undefined) return bots;
  const byId = new Map(bots.map((bot) => [bot.id, bot]));
  const { ungrouped, groups } = layout.layout;
  return [...ungrouped, ...groups.flatMap((group) => group.botIds)].flatMap(
    (id) => byId.get(id) ?? [],
  );
}

/** Over a new thread's message field: a face for each bot of the open space, and all of them behind. */
export function NewThreadTeam(props: {
  readonly draftId: DraftId;
  readonly environmentId: EnvironmentId;
  readonly onSelect: (bot: Bot | null) => void;
}) {
  const gt = useGT();
  const { draftId, environmentId } = props;
  const view = useSpaceView();
  const team = useTeam(environmentId);
  const chosen = useDraftBot(environmentId, draftId);
  if (team === null) return null;
  const { shown, hasMore } = teamRow(team, chosen?.id ?? null, (bot) =>
    isInOpenSpace(view, spaceRefOfBot(view, environmentId, bot.id)),
  );
  return (
    <div className="flex flex-col items-center gap-4 pb-18">
      <h1
        className={
          team.length > 0
            ? "sr-only"
            : "text-center font-normal text-3xl text-foreground tracking-tight"
        }
      >
        <T>What should we work on?</T>
      </h1>
      <DraftGroupName draftId={draftId} environmentId={environmentId} />
      {team.length === 0 ? null : (
        <div data-new-thread-team="" className="flex w-full justify-center gap-3">
          <ToggleGroup
            aria-label={gt`Bot`}
            className="contents"
            value={chosen === null ? [] : [chosen.id]}
            // Pressing the chosen face again leaves the thread without a bot.
            onValueChange={([id]) => props.onSelect(team.find((bot) => bot.id === id) ?? null)}
          >
            {shown.map((bot) => (
              <Toggle key={bot.id} value={bot.id} aria-label={bot.name} className={PLACE_CLASS}>
                <BotFace environmentId={environmentId} bot={bot} size={44} />
                <PlaceName>{bot.name}</PlaceName>
              </Toggle>
            ))}
          </ToggleGroup>
          {hasMore ? (
            <MoreBots
              environmentId={environmentId}
              team={team}
              chosen={chosen}
              onSelect={props.onSelect}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Under its place, out of the row's flow: the row keeps its size whichever name shows. */
function PlaceName(props: { readonly children: string }) {
  return (
    <span
      aria-hidden
      data-place-name=""
      className="pointer-events-none absolute top-full left-1/2 mt-2 max-w-28 -translate-x-1/2 truncate font-medium text-foreground text-nd-control"
    >
      {props.children}
    </span>
  );
}

function MoreBots(props: {
  readonly environmentId: EnvironmentId;
  readonly team: ReadonlyArray<Bot>;
  readonly chosen: Bot | null;
  readonly onSelect: (bot: Bot | null) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const items: ReadonlyArray<TeamItem> = [
    { value: NO_BOT, label: gt`No bot`, bot: null },
    ...props.team.map((bot) => ({ value: bot.id, label: bot.name, bot })),
  ];
  return (
    <Combobox
      items={items}
      autoHighlight
      itemToStringLabel={(item: TeamItem) => item.label}
      isItemEqualToValue={(a: TeamItem, b: TeamItem) => a.value === b.value}
      open={open}
      onOpenChange={setOpen}
      value={items.find((item) => item.value === (props.chosen?.id ?? NO_BOT)) ?? null}
      onValueChange={(item: TeamItem | null) => {
        if (!item) return;
        setOpen(false);
        props.onSelect(item.bot);
      }}
    >
      <ComboboxTrigger
        render={<button type="button" aria-label={gt`All bots`} className={PLACE_CLASS} />}
      >
        <EllipsisIcon aria-hidden className="size-5" />
        <PlaceName>{gt`All bots`}</PlaceName>
      </ComboboxTrigger>
      <ComboboxPopup align="end" className="w-72 overflow-hidden">
        <ComboboxSearchInput aria-label={gt`Search a bot`} placeholder={gt`Search a bot`} />
        <ComboboxEmpty>
          <T>No matching bots.</T>
        </ComboboxEmpty>
        <ComboboxList>
          {(item: TeamItem) => (
            <ComboboxItem key={item.value} value={item}>
              <span className="flex min-w-0 items-center gap-2">
                {item.bot === null ? (
                  <BotIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
                ) : (
                  <BotFace environmentId={props.environmentId} bot={item.bot} size={20} />
                )}
                <span className="truncate">{item.label}</span>
                {item.bot === null || item.bot.role === "" ? null : (
                  <span className="truncate text-muted-foreground">{item.bot.role}</span>
                )}
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}
