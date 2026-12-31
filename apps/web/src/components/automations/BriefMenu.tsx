import type { AutomationReference } from "@yunoo/contracts";
import { foldSearchText } from "@yunoo/shared/path";
import { useGT } from "gt-react";
import { FileTextIcon, PackageIcon } from "lucide-react";
import { type ElementType, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { cn } from "~/lib/utils";
import { useComposerPathSearch } from "~/state/queries";
import { usePortalContainer } from "../ui/portal-container";
import type { InfoGroup } from "./automationInfos";
import type { BriefPlaces } from "./useBriefFiles";

/** What is being typed to put something in: its sign, then the start of its name. */
export interface BriefTrigger {
  readonly sign: "$" | "@" | "/";
  readonly words: string;
  /** Where the sign is in the document. */
  readonly from: number;
}

export type BriefPick =
  | { readonly kind: "skill"; readonly name: string }
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "info"; readonly reference: AutomationReference };

interface MenuItem {
  readonly key: string;
  readonly name: string;
  readonly said: string;
  readonly Icon: ElementType<{ className?: string }>;
  readonly pick: BriefPick;
}
interface MenuGroup {
  readonly title: string;
  readonly items: ReadonlyArray<MenuItem>;
}

const folderOf = (path: string) => path.replace(/[/\\][^/\\]*$|^[^/\\]*$/, "");
const nameOf = (path: string) => path.replace(/^.*[/\\]/, "");

/** What the sign typed offers: skills, or what earlier steps give and the files of the project. */
export function useBriefMenu(props: {
  readonly trigger: BriefTrigger | null;
  readonly skills: { readonly title: string; readonly offered: ReadonlyArray<OfferedSkill> };
  readonly infos: ReadonlyArray<InfoGroup>;
  readonly places: BriefPlaces;
}): { readonly groups: ReadonlyArray<MenuGroup>; readonly isSearching: boolean } {
  const gt = useGT();
  const { infos, places, skills, trigger } = props;
  const words = foldSearchText(trigger?.words ?? "");
  const wantsFiles = trigger?.sign === "@" && places.project !== null;
  const files = useComposerPathSearch({
    environmentId: wantsFiles ? places.environmentId : null,
    cwd: wantsFiles ? (places.project?.folder ?? null) : null,
    query: wantsFiles ? (trigger?.words ?? "") : null,
  });
  if (trigger === null) return { groups: [], isSearching: false };
  const matches = (name: string) => foldSearchText(name).includes(words);
  const starts = (name: string) => Number(foldSearchText(name).startsWith(words));
  const groups: ReadonlyArray<MenuGroup> =
    trigger.sign === "@"
      ? [
          {
            title: gt`What earlier steps give`,
            items: infos.flatMap((group) =>
              group.infos
                .filter((info) => matches(info.label) || matches(group.name))
                .map((info) => ({
                  key: `info:${group.step}:${info.path.join(".")}`,
                  name: info.label,
                  said: info.example ?? group.name,
                  Icon: group.Icon,
                  pick: { kind: "info", reference: { step: group.step, path: info.path } },
                })),
            ),
          },
          {
            title: gt`Files of ${{ project: places.project?.title ?? "" }}`,
            items: files.entries
              .filter((entry) => wantsFiles && entry.kind === "file")
              .map((entry) => ({
                key: `file:${entry.path}`,
                name: nameOf(entry.path),
                said: folderOf(entry.path),
                Icon: FileTextIcon,
                pick: { kind: "file", path: entry.path },
              })),
          },
        ]
      : [
          {
            title: skills.title,
            items: skills.offered
              .filter((skill) => matches(skill.name))
              .toSorted((left, right) => starts(right.name) - starts(left.name))
              .map((skill) => ({
                key: `skill:${skill.name}`,
                name: skill.name,
                said: skill.said,
                Icon: PackageIcon,
                pick: { kind: "skill", name: skill.name },
              })),
          },
        ];
  return {
    groups: groups.filter(({ items }) => items.length > 0),
    isSearching: wantsFiles && files.isPending,
  };
}

export interface OfferedSkill {
  readonly name: string;
  readonly said: string;
}

const WIDTH = 380;
const HEIGHT = 280;
const MARGIN = 8;

/** The list under the sign being typed. The text keeps the focus: its keys choose here. */
export function BriefMenu(props: {
  readonly id: string;
  readonly groups: ReadonlyArray<MenuGroup>;
  readonly isSearching: boolean;
  readonly chosen: number;
  /** Where the sign is on screen, as it moves. */
  readonly placeOf: () => { readonly left: number; readonly top: number; readonly bottom: number };
  readonly onChoose: (index: number) => void;
  readonly onPick: (pick: BriefPick) => void;
}) {
  const gt = useGT();
  const container = usePortalContainer();
  const list = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<ReturnType<typeof props.placeOf> | null>(null);
  const { chosen, placeOf } = props;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the menu follows the sign typed, in a text that scrolls and wraps
  useLayoutEffect(() => {
    const follow = () => {
      const next = placeOf();
      setPlace((now) =>
        now?.left === next.left && now.top === next.top && now.bottom === next.bottom ? now : next,
      );
    };
    follow();
    window.addEventListener("resize", follow);
    window.addEventListener("scroll", follow, true);
    return () => {
      window.removeEventListener("resize", follow);
      window.removeEventListener("scroll", follow, true);
    };
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the line chosen with the keys stays in sight
  useLayoutEffect(() => {
    list.current?.querySelector(`[id$="-${chosen}"]`)?.scrollIntoView({ block: "nearest" });
  }, [chosen]);
  if (place === null) return null;
  const isAbove =
    place.bottom + HEIGHT + MARGIN > window.innerHeight &&
    place.top > window.innerHeight - place.bottom;
  const width = Math.min(WIDTH, window.innerWidth - 2 * MARGIN);
  const items = props.groups.flatMap((group) => group.items);
  return createPortal(
    <div
      ref={list}
      id={props.id}
      role="listbox"
      aria-label={gt`What to insert`}
      className="fixed z-[130] overflow-y-auto rounded-xl border border-nd-line-selected bg-popover p-1.25 text-nd-body text-foreground"
      style={{
        width,
        left: Math.max(MARGIN, Math.min(place.left - 6, window.innerWidth - width - MARGIN)),
        maxHeight: Math.min(
          HEIGHT,
          (isAbove ? place.top : window.innerHeight - place.bottom) - 2 * MARGIN,
        ),
        ...(isAbove ? { bottom: window.innerHeight - place.top + 6 } : { top: place.bottom + 6 }),
      }}
      // The text keeps the caret where the choice goes.
      onMouseDown={(event) => event.preventDefault()}
    >
      {props.groups.map((group) => (
        <div key={group.title} role="group" aria-label={group.title}>
          <div aria-hidden className="truncate px-2.25 pt-1.5 pb-1 text-xs text-muted-foreground">
            {group.title}
          </div>
          {group.items.map((item) => {
            const at = items.indexOf(item);
            return (
              <div
                key={item.key}
                id={`${props.id}-${at}`}
                role="option"
                aria-selected={at === chosen}
                className={cn(
                  "flex h-7.5 cursor-default items-center gap-2.25 rounded-nd-control px-2.25",
                  at === chosen && "bg-accent",
                )}
                onMouseMove={() => props.onChoose(at)}
                onClick={() => props.onPick(item.pick)}
              >
                <item.Icon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="max-w-3/5 shrink-0 truncate">{item.name}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {item.said}
                </span>
              </div>
            );
          })}
        </div>
      ))}
      {items.length > 0 ? null : (
        <p role="status" className="px-2.25 py-1.5 text-muted-foreground">
          {props.isSearching ? gt`Searching…` : gt`Nothing by that name.`}
        </p>
      )}
    </div>,
    container ?? document.body,
  );
}
