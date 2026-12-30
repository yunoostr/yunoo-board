import type { DesignElement } from "@yunoo/contracts";
import { part, plural, T, useGT } from "gt-react";
import { Trash2Icon } from "lucide-react";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";

import { DesignField } from "../DesignFields";
import { layerName } from "../designText";
import { addButton, DesignSection } from "../style/DesignStyleParts";
import type { LostStates } from "./designStates";

/** The states of the component that is selected: add one, name it, take it away. */
export function DesignStatesFields({
  states,
  disabled,
  onAdd,
  onRename,
  onDelete,
}: {
  readonly states: ReadonlyArray<DesignElement>;
  readonly disabled: boolean;
  readonly onAdd: () => void;
  readonly onRename: (state: DesignElement, name: string) => void;
  readonly onDelete: (state: DesignElement) => void;
}) {
  const gt = useGT();
  const nameOf = useStateName();
  return (
    <DesignSection
      title={gt({ context: "of a component, such as normal, hovered or disabled" })`States`}
      isEmpty={states.length === 0}
      action={disabled ? null : addButton(gt`Add a state`, { onClick: onAdd })}
    >
      <ul className="flex flex-col gap-1.5">
        {states.map((state) => {
          const name = nameOf(state);
          return (
            <li key={state.id} className="flex items-center gap-1">
              <DesignField
                aria-label={gt`Name of the state ${{ name }}`}
                maxLength={200}
                disabled={disabled}
                value={name}
                onCommit={(typed) => {
                  if (typed.trim() !== "") onRename(state, typed.trim());
                }}
              />
              {/* The last one goes with the component. */}
              {states.length === 1 ? null : (
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  disabled={disabled}
                  aria-label={gt`Delete the state ${{ name }}`}
                  onClick={() => onDelete(state)}
                >
                  <Trash2Icon />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </DesignSection>
  );
}

/** What a state is called. */
function useStateName() {
  const gt = useGT();
  return (state: DesignElement) => layerName(state) ?? gt`Untitled`;
}

/** Which state a copy shows. */
export function StateSelect({
  label,
  value,
  states,
  disabled = false,
  onChoose,
}: {
  readonly label: string;
  readonly value: string;
  readonly states: ReadonlyArray<DesignElement>;
  readonly disabled?: boolean;
  readonly onChoose: (id: string) => void;
}) {
  const nameOf = useStateName();
  return (
    <Select
      value={value}
      disabled={disabled}
      items={states.map((state) => ({ value: state.id as string, label: nameOf(state) }))}
      onValueChange={(next) => {
        if (next !== null && next !== value) onChoose(next);
      }}
    >
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectPopup>
        {states.map((state) => (
          <SelectItem key={state.id} value={state.id}>
            {nameOf(state)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** Asks which state the copies of a deleted one take instead. */
export function LostStatesDialog({
  lost: { lost, others, count },
  onCancel,
  onConfirm,
}: {
  readonly lost: LostStates;
  readonly onCancel: () => void;
  readonly onConfirm: (instead: string) => void;
}) {
  const gt = useGT();
  const nameOf = useStateName();
  const [instead, setInstead] = useState<string>(others[0]!.id);
  const name = lost.map(nameOf).join(", ");
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{gt`Delete the state “${{ name }}”?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {gt`${plural({ count }, { one: part`${{ count }} copy shows it.`, other: part`${{ count }} copies show it.` })} Choose the state to show instead. Texts and colors of their own stay.`}
          </AlertDialogDescription>
          <StateSelect
            label={gt`State to show instead`}
            value={instead}
            states={others}
            onChoose={setInstead}
          />
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button variant="destructive" onClick={() => onConfirm(instead)}>
            <T>Delete</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
