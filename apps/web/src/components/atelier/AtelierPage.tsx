import {
  type Bot,
  type EnvironmentId,
  type SkillDraft as BotSkillDraft,
  type SkillLibraryEntry,
} from "@yunoo/contracts";
import { T, useGT, Var } from "gt-react";
import { ListFilterIcon } from "~/icons";

import { StillBotAvatar } from "../bots/BotAvatar";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { isFiltered, type SkillFilter, sortedByName } from "./atelierSkills.logic";
import { type SkillSource, useSourceLabels } from "./skillPresentation";
import { useGiveSkill } from "./useGiveSkill";
import { useSwitchChoices } from "./useSwitchChoices";

export type { AtelierSearch } from "./atelierSearch";

export function SkillFilterMenu(props: {
  readonly filter: SkillFilter;
  readonly onChange: (filter: SkillFilter) => void;
  readonly sources: ReadonlyArray<SkillSource>;
  readonly bots: ReadonlyArray<Bot>;
  readonly environmentId: EnvironmentId | null;
  /** Where the Atelier has apps: whether only those to reconnect show. */
  readonly reconnect?: {
    readonly checked: boolean;
    readonly onChange: (checked: boolean) => void;
  };
}) {
  const gt = useGT();
  const sourceLabels = useSourceLabels();
  const { filter } = props;
  const option = (label: string, checked: boolean, onChange: (checked: boolean) => void) => (
    <label key={label} className="flex cursor-pointer items-center gap-2.5 py-1.5 text-sm">
      <Checkbox checked={checked} onCheckedChange={onChange} />
      {label}
    </label>
  );
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant={
              isFiltered(filter) || props.reconnect?.checked === true ? "secondary" : "ghost"
            }
            size="icon-xs"
            aria-label={gt`Filters`}
          />
        }
      >
        <ListFilterIcon />
      </PopoverTrigger>
      <PopoverPopup align="end" aria-label={gt`Filters`}>
        <div className="w-52 max-w-[calc(100vw-2rem)]">
          <div className="mb-1 text-xs font-medium text-muted-foreground">
            <T>Show</T>
          </div>
          {option(gt`Given to a bot`, filter.given, (given) =>
            props.onChange({ ...filter, given }),
          )}
          {option(gt`Given to no bot`, filter.unused, (unused) =>
            props.onChange({ ...filter, unused }),
          )}
          {props.reconnect === undefined
            ? null
            : option(gt`To reconnect`, props.reconnect.checked, props.reconnect.onChange)}
          {props.reconnect !== undefined && props.sources.length === 0 ? null : (
            <div className="mt-3 mb-1 text-xs font-medium text-muted-foreground">
              {props.reconnect === undefined ? <T>Source</T> : <T>Source of the skills</T>}
            </div>
          )}
          {props.sources.map((source) =>
            option(sourceLabels[source], filter.sources.includes(source), (checked) =>
              props.onChange({
                ...filter,
                sources: checked
                  ? [...filter.sources, source]
                  : filter.sources.filter((other) => other !== source),
              }),
            ),
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** One bot's skills and the others it can take, and the switch of each. */
export function useBotSkills(
  environmentId: EnvironmentId | null,
  bot: Bot,
  skills: ReadonlyArray<SkillLibraryEntry>,
) {
  const { give, error } = useGiveSkill(environmentId);
  const list = bot.skills.join("\n");
  const choices = useSwitchChoices<string>(() => list);
  const own = (skill: SkillLibraryEntry) =>
    skill.versions.some((version) => version.botId === bot.id);
  const on = (skill: SkillLibraryEntry) =>
    choices.chosen(skill.name) ?? (own(skill) || bot.skills.includes(skill.name));
  const toggle = async (name: string, next: boolean) => {
    choices.choose(name, next);
    if (!(await give(bot.id, name, next))) choices.forget(name);
  };
  const has = sortedByName(skills.filter((skill) => own(skill) || bot.skills.includes(skill.name)));
  // Another bot's own skill cannot be turned on here: it is shared from its page first.
  const others = sortedByName(
    skills.filter(
      (skill) =>
        !(own(skill) || bot.skills.includes(skill.name)) &&
        skill.versions.length > 0 &&
        skill.versions.every((version) => version.botId === undefined),
    ),
  );
  return { has, others, own, on, toggle, error };
}

/** Skills a bot was writing when its window closed: each one can be resumed. */
export function DraftsInProgress(props: {
  readonly environmentId: EnvironmentId;
  readonly drafts: ReadonlyArray<BotSkillDraft>;
  readonly bots: ReadonlyMap<string, Bot>;
  readonly onResume: (draft: BotSkillDraft) => void;
}) {
  const gt = useGT();
  const shown = props.drafts.filter((draft) => props.bots.has(draft.botId));
  if (shown.length === 0) return null;
  return (
    <section aria-label={gt`Skills in progress`} className="mb-8 flex flex-col">
      {shown.map((draft) => {
        const bot = props.bots.get(draft.botId)!;
        return (
          <div key={draft.id} className="flex items-center gap-3 border-b py-3">
            <StillBotAvatar environmentId={props.environmentId} bot={bot} size={30} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                {draft.name === "" ? draft.request : draft.name}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                <T>
                  In progress with <Var>{bot.name}</Var>
                </T>
              </span>
            </span>
            <Button size="sm" variant="outline" onClick={() => props.onResume(draft)}>
              <T>Resume</T>
            </Button>
          </div>
        );
      })}
    </section>
  );
}
