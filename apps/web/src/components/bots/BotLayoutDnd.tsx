import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { moveBotInLayout } from "@yunoo/client-runtime/state/bots";
import { BotId, type BotLayout } from "@yunoo/contracts";
import type { ReactNode } from "react";

// The lists are vertical and sit in a scroller: a row dragged sideways or past its end would be
// clipped by the scroller and grow its scrollbars.
const DRAG_MODIFIERS = [restrictToVerticalAxis, restrictToFirstScrollableAncestor];

/** The container of the bots that belong to no group. */
export const UNGROUPED = "ungrouped";

/**
 * Lets the owner drag bots within and between the lists of one environment. `disabled` keeps
 * them in place, while the saved layout has not arrived. The rows turn their own `useSortable`
 * off too: the sensors stay the same, so dnd-kit's hooks keep a stable shape.
 */
export function BotLayoutDnd(props: {
  readonly layout: BotLayout;
  readonly disabled: boolean;
  readonly onChange: (layout: BotLayout) => void;
  readonly children: ReactNode;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (props.disabled || over === null || active.id === over.id) return;
    // A bot row carries its place in `sortable`; an empty list is dropped on through `container`.
    const container: string | undefined =
      over.data.current?.sortable?.containerId ?? over.data.current?.container;
    const index: number | undefined = over.data.current?.sortable?.index;
    const group = props.layout.groups.find((entry) => entry.id === container);
    if (container !== UNGROUPED && group === undefined) return;
    const target = group === undefined ? props.layout.ungrouped : group.botIds;
    props.onChange(
      moveBotInLayout(
        props.layout,
        BotId.make(String(active.id)),
        group?.id ?? null,
        index ?? target.length,
      ),
    );
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={DRAG_MODIFIERS}
      onDragEnd={handleDragEnd}
    >
      {props.children}
    </DndContext>
  );
}

/** One list of bots a bot can be dropped on, even when it is empty. */
export function BotDropList(props: {
  readonly container: string;
  readonly items: ReadonlyArray<BotId>;
  readonly as: "ul" | "div";
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const { setNodeRef } = useDroppable({
    id: `container:${props.container}`,
    data: { container: props.container },
  });
  const Tag = props.as;
  return (
    <SortableContext
      id={props.container}
      items={[...props.items]}
      strategy={verticalListSortingStrategy}
    >
      <Tag ref={setNodeRef} className={props.className}>
        {props.children}
      </Tag>
    </SortableContext>
  );
}
