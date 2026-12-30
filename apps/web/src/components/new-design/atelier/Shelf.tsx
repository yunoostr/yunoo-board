import type { Bot, EnvironmentId, SkillCategory } from "@yunoo/contracts";
import { T } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { createContext, type ReactNode, useId } from "react";

import { cn } from "~/lib/utils";
import { CATEGORY_ICONS } from "../../atelier/skillCategories";
import { StillBotAvatar } from "../../bots/BotAvatar";
import type { CatalogRowProps } from "../../catalog/Catalog";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";

/** Whether a catalog's sections and rows show as shelves of cards: in the new design's Atelier. */
export const ShelvesContext = createContext(false);

const FACES = 3;

/** One shelf: its name and count, the way to the rest of it, then its cards. */
export function Shelf(props: {
  readonly title: ReactNode;
  readonly count?: ReactNode;
  readonly onShowAll?: () => void;
  readonly children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2">
        <h2 id={titleId} className="min-w-0 truncate font-medium">
          {props.title}
        </h2>
        {props.count === undefined ? null : (
          <span className="shrink-0 text-nd-text-faint tabular-nums">{props.count}</span>
        )}
        {props.onShowAll === undefined ? null : (
          <button
            type="button"
            aria-describedby={titleId}
            onClick={props.onShowAll}
            className="ms-auto flex shrink-0 cursor-pointer items-center gap-1 rounded-md text-xs text-nd-text-faint outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <T>See all</T>
            <ChevronRightIcon aria-hidden className="size-3" />
          </button>
        )}
      </div>
      {props.children}
    </section>
  );
}

/** Cards side by side: three on a wide page, one on a narrow one. */
export function ShelfGrid({ children }: { readonly children: ReactNode }) {
  return (
    <ul className="grid grid-cols-1 gap-2 @lg:grid-cols-2 @3xl:grid-cols-3" data-slot="nd-shelf">
      {children}
    </ul>
  );
}

/** An app's logo or a skill's icon in its square. */
export function ShelfTile({
  tint,
  large = false,
  children,
}: {
  /** Colors the square by the kind of skill; an app's logo has its own colors. */
  readonly tint?: string | undefined;
  readonly large?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <span
      data-slot="nd-shelf-tile"
      data-large={large || undefined}
      data-tint={tint}
      className="flex shrink-0 items-center justify-center border border-nd-line-input bg-nd-raised"
    >
      {children}
    </span>
  );
}

/** A skill's square: the icon and the color of its category. */
export function SkillTile({
  category,
  large = false,
}: {
  readonly category: string;
  readonly large?: boolean;
}) {
  const known = Object.keys(CATEGORY_ICONS).find((id): id is SkillCategory => id === category);
  return (
    <ShelfTile tint={known ?? "other"} large={large}>
      {CATEGORY_ICONS[known ?? "other"]}
    </ShelfTile>
  );
}

/** What a card offers when no bot has it yet. The card itself opens the page that does it. */
export function ShelfOffer({ children }: { readonly children: ReactNode }) {
  return (
    <span className="flex h-6 shrink-0 items-center rounded-nd-control border border-nd-line-selected px-2.25 text-xs text-nd-text">
      {children}
    </span>
  );
}

/** The faces of the bots that have it, or the offer to give it. */
export function ShelfFaces(props: {
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyArray<Bot>;
  /** Read aloud in place of the faces. */
  readonly names: string;
}) {
  const { bots } = props;
  if (bots.length === 0) {
    return (
      <ShelfOffer>
        <T context="give a skill or an app to a bot">Give</T>
      </ShelfOffer>
    );
  }
  const rest = bots.length - FACES;
  return (
    <span role="img" aria-label={props.names} className="flex shrink-0 items-center gap-0.5">
      {bots.slice(0, FACES).map((bot) => (
        <StillBotAvatar key={bot.id} environmentId={props.environmentId} bot={bot} size={20} />
      ))}
      {rest > 0 ? (
        <span className="ms-0.5 text-xs text-nd-text-faint tabular-nums">+{rest}</span>
      ) : null}
    </span>
  );
}

/** One app, server or skill. With `onOpen` the whole card opens; a control in it is its own target. */
export function ShelfCard(props: CatalogRowProps) {
  const nameClass = cn("truncate font-medium", props.isCode === true && "font-mono text-xs");
  return (
    <li className="relative flex min-h-19 min-w-0 list-none items-center gap-3 rounded-nd-panel border border-nd-line px-3.25 py-2 has-[>button:hover]:border-nd-line-selected has-[>button:hover]:bg-nd-hover">
      {props.onOpen === undefined ? null : (
        <button
          type="button"
          aria-label={props.fullName ?? props.name}
          onClick={props.onOpen}
          className="absolute inset-0 cursor-pointer rounded-nd-panel outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
      )}
      <span className="pointer-events-none flex shrink-0">{props.icon}</span>
      <span className="pointer-events-none min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          {props.fullName === undefined || props.fullName === props.name ? (
            <span className={nameClass}>{props.name}</span>
          ) : (
            <SharedTooltipTrigger
              // Over the card's button to have a hover of its own: a click still opens the card.
              render={
                <span
                  onClick={props.onOpen}
                  className={cn(nameClass, "pointer-events-auto relative cursor-pointer")}
                />
              }
              label={props.fullName}
              align="start"
            >
              {props.name}
            </SharedTooltipTrigger>
          )}
        </span>
        <span
          className={cn(
            "block text-xs leading-4 text-balance text-nd-text-muted",
            !props.wraps && "line-clamp-2",
          )}
        >
          {props.note === undefined ? null : (
            <span className="text-nd-text-faint">{props.note} · </span>
          )}
          {props.description}
        </span>
      </span>
      {props.trailing === undefined ? null : (
        <span className="pointer-events-none relative flex shrink-0 [&_[role=switch]]:pointer-events-auto [&_button]:pointer-events-auto">
          {props.trailing}
        </span>
      )}
    </li>
  );
}
