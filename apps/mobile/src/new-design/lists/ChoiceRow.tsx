import { useState, type ReactNode } from "react";

import type { AppSymbolName } from "../../components/ui/AppSymbol.android";
import { NdIcon } from "../NdIcon";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdSheet } from "../NdSheet";
import { NdText } from "../NdText";

export interface Choice {
  readonly key: string;
  readonly label: string;
  readonly icon?: AppSymbolName;
  readonly leading?: ReactNode;
  readonly selected: boolean;
  readonly onPick: () => void;
}

export interface ChoiceGroup {
  readonly title?: string;
  readonly choices: ReadonlyArray<Choice>;
}

/** A row that says what is chosen and opens the sheet to choose something else. */
export function ChoiceRow(props: {
  readonly title: string;
  readonly value: string;
  readonly icon?: AppSymbolName;
  readonly leading?: ReactNode;
  readonly groups: ReadonlyArray<ChoiceGroup>;
  readonly disabled?: boolean;
  /** Several can be chosen, so the sheet stays open. */
  readonly several?: boolean;
  /** Under the choices, such as why some are missing. */
  readonly note?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const groups = props.groups.filter((group) => group.choices.length > 0);
  return (
    <>
      <NdRow
        icon={props.icon}
        leading={props.leading}
        title={props.title}
        trailing={props.value}
        accessibilityLabel={`${props.title}, ${props.value}`}
        disabled={props.disabled}
        onPress={groups.length === 0 ? undefined : () => setOpen(true)}
      />
      <NdSheet open={open} onClose={() => setOpen(false)} title={props.title}>
        {groups.map((group, index) => (
          <GroupRows key={group.title ?? "first"} first={index === 0} title={group.title}>
            {group.choices.map((choice) => (
              <NdRow
                key={choice.key}
                icon={choice.icon}
                leading={choice.leading}
                title={choice.label}
                selected={choice.selected}
                trailing={choice.selected ? <NdIcon name="checkmark" /> : undefined}
                onPress={() => {
                  if (!props.several) setOpen(false);
                  choice.onPick();
                }}
              />
            ))}
          </GroupRows>
        ))}
        {props.note === undefined ? null : (
          <NdText size="note" className="text-nd-muted" style={{ padding: 20 }}>
            {props.note}
          </NdText>
        )}
      </NdSheet>
    </>
  );
}

function GroupRows(props: {
  readonly title: string | undefined;
  readonly first: boolean;
  readonly children: ReactNode;
}) {
  return (
    <>
      {props.title === undefined ? null : (
        <NdSectionTitle first={props.first}>{props.title}</NdSectionTitle>
      )}
      {props.children}
    </>
  );
}
