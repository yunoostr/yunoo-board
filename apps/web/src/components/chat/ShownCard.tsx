import type { OrchestrationV2ProjectedTurnItem, ScopedThreadRef } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { PencilRulerIcon, ShapesIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { designEnvironment } from "~/state/design";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";

import { openDesignAt } from "../design/mini/openDesign";

type ShownItem = Extract<OrchestrationV2ProjectedTurnItem["item"], { readonly type: "shown" }>;
type DesignShown = Extract<NonNullable<ShownItem["target"]>, { readonly tool: "design" }>;

/** What an agent made or showed in one of Yunoo's tools: a way there from the chat. */
export function ShownCard({
  panelRef,
  item,
}: {
  /** The thread whose side panel opens the tool. Null where a chat is only read. */
  readonly panelRef: ScopedThreadRef | null;
  readonly item: ShownItem;
}) {
  if (item.target === null) {
    return (
      <Card
        icon={<ShapesIcon className="size-4 text-secondary-label" aria-hidden />}
        name={item.name}
        isGone
        note={<T>Update Yunoo to open this</T>}
      />
    );
  }
  return <DesignCard panelRef={panelRef} name={item.name} target={item.target} />;
}

function DesignCard({
  panelRef,
  name: nameThen,
  target,
}: {
  readonly panelRef: ScopedThreadRef | null;
  readonly name: string;
  readonly target: DesignShown;
}) {
  const gt = useGT();
  const configs = useServerConfigs();
  const config = panelRef === null ? undefined : configs.get(panelRef.environmentId);
  const pages = useEnvironmentQuery(
    panelRef !== null && config?.environment.capabilities.designPages === true
      ? designEnvironment.pages({
          environmentId: panelRef.environmentId,
          input: { target: { type: "thread", threadId: target.threadId } },
        })
      : null,
  ).data?.pages;
  const page = pages?.find(({ id }) => id === target.pageId);
  const isDeleted = pages !== undefined && page === undefined;
  const name = (page === undefined ? nameThen : page.name) || gt`Untitled`;
  return (
    <Card
      icon={<PencilRulerIcon className="size-4 text-secondary-label" aria-hidden />}
      name={name}
      isGone={isDeleted}
      note={isDeleted ? <T>This page was deleted</T> : <T>Design</T>}
      {...(!isDeleted &&
        panelRef !== null && {
          label: gt`Open ${{ name }} in Design`,
          onOpen: () => openDesignAt(panelRef, target),
        })}
    />
  );
}

function Card({
  icon,
  name,
  note,
  label,
  onOpen,
  isGone = false,
}: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly note: ReactNode;
  readonly label?: string;
  /** Absent when it leads nowhere. */
  readonly onOpen?: () => void;
  readonly isGone?: boolean;
}) {
  const className =
    "flex w-full min-w-0 items-center gap-3 rounded-xl border border-border/60 bg-card p-3 text-start text-sm";
  const content = (
    <>
      <span className="flex size-5 shrink-0 items-center justify-center">{icon}</span>
      <span
        className={cn("min-w-0 flex-1 truncate font-medium", isGone && "text-muted-foreground")}
      >
        {name}
      </span>
      <span className="shrink-0 text-muted-foreground text-xs">{note}</span>
    </>
  );
  return onOpen === undefined ? (
    <div data-v2-item-type="shown" className={className}>
      {content}
    </div>
  ) : (
    <button
      type="button"
      data-v2-item-type="shown"
      aria-label={label}
      className={cn(
        className,
        "cursor-pointer outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
      )}
      onClick={onOpen}
    >
      {content}
    </button>
  );
}
