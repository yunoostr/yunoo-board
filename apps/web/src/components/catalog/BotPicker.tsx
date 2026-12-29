import type { Bot, BotId, BotLayout, EnvironmentId } from "@yunoo/contracts";
import { completeBotLayout } from "@yunoo/client-runtime/state/bots";
import { useGT } from "gt-react";
import { CheckIcon, PlusIcon, SearchIcon } from "lucide-react";
import { useState } from "react";

import { StillBotAvatar } from "../bots/BotAvatar";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

/** A search and the bots by group, in the owner's order; those of `has` are checked and not picked. */
export function BotPickerList(props: {
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyArray<Bot>;
  readonly layout: BotLayout;
  readonly has: ReadonlyArray<BotId>;
  readonly onPick: (bot: Bot) => void;
}) {
  const gt = useGT();
  const [search, setSearch] = useState("");
  const words = search.trim().toLowerCase();
  const byId = new Map(props.bots.map((bot) => [bot.id, bot]));
  const layout = completeBotLayout(props.bots, props.layout);
  const sections = [
    { id: "", name: null, botIds: layout.ungrouped },
    ...layout.groups.map((group) => ({ id: group.id, name: group.name, botIds: group.botIds })),
  ]
    .map((section) => ({
      ...section,
      bots: section.botIds.flatMap((id) => {
        const bot = byId.get(id);
        return bot !== undefined && (words === "" || bot.name.toLowerCase().includes(words))
          ? [bot]
          : [];
      }),
    }))
    .filter((section) => section.bots.length > 0);
  return (
    <div className="flex w-[21rem] max-w-[calc(100vw-2rem)] flex-col gap-1">
      <InputGroup variant="filled">
        <InputGroupAddon>
          <SearchIcon aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          autoFocus
          aria-label={gt`Search a bot`}
          placeholder={gt`Search a bot`}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
      </InputGroup>
      <div className="max-h-[300px] overflow-y-auto">
        {sections.map((section) => (
          <div key={section.id} role="group" aria-label={section.name ?? undefined}>
            {section.name === null ? null : (
              <div className="px-2.5 pt-2.5 pb-1 text-xs font-medium text-muted-foreground">
                {section.name}
              </div>
            )}
            {section.bots.map((bot) => {
              const has = props.has.includes(bot.id);
              return (
                <button
                  key={bot.id}
                  type="button"
                  disabled={has}
                  aria-pressed={has}
                  onClick={() => props.onPick(bot)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:text-muted-foreground disabled:hover:bg-transparent"
                >
                  <StillBotAvatar environmentId={props.environmentId} bot={bot} size={22} />
                  <span className="min-w-0 flex-1 truncate">{bot.name}</span>
                  {has ? <CheckIcon aria-hidden className="size-4" /> : null}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * "Give to another bot": a dashed plus, or the page's main button, that opens the bots. The popover stays open, so several bots
 * are given one after the other.
 */
export function BotPicker(props: {
  readonly label: string;
  readonly primary?: boolean;
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyArray<Bot>;
  readonly layout: BotLayout;
  readonly has: ReadonlyArray<BotId>;
  readonly onPick: (bot: Bot) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger
        render={
          props.primary === true ? (
            <Button />
          ) : (
            <button
              type="button"
              className="flex w-full items-center gap-3 rounded-lg py-3 text-start text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
          )
        }
      >
        {props.primary === true ? (
          <PlusIcon aria-hidden />
        ) : (
          <span className="flex size-[30px] shrink-0 items-center justify-center rounded-full border border-dashed">
            <PlusIcon aria-hidden className="size-4" />
          </span>
        )}
        {props.label}
      </PopoverTrigger>
      <PopoverPopup align="start" aria-label={props.label}>
        <BotPickerList
          environmentId={props.environmentId}
          bots={props.bots}
          layout={props.layout}
          has={props.has}
          onPick={props.onPick}
        />
      </PopoverPopup>
    </Popover>
  );
}
