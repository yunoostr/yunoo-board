import type { ReactNode } from "react";

import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../../ui/menu";

export interface TicketChoice {
  readonly value: string;
  readonly label: string;
  readonly icon: ReactNode;
}

/** A field's value that opens the list of the others. */
export function ChoiceMenu({
  label,
  value,
  choices,
  disabled = false,
  onChange,
}: {
  readonly label: string;
  readonly value: TicketChoice;
  readonly choices: ReadonlyArray<TicketChoice>;
  readonly disabled?: boolean;
  readonly onChange: (value: string) => void;
}) {
  return (
    <Menu>
      <MenuTrigger
        aria-label={`${label}: ${value.label}`}
        disabled={disabled}
        render={
          <button
            type="button"
            className="-mx-1.5 flex h-7 max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-nd-control px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:opacity-64"
          />
        }
      >
        {value.icon}
        <span className="truncate">{value.label}</span>
      </MenuTrigger>
      <MenuPopup align="end" className="max-h-80">
        <MenuRadioGroup value={value.value} onValueChange={onChange}>
          {choices.map((choice) => (
            <MenuRadioItem key={choice.value} value={choice.value} closeOnClick>
              <span className="flex min-w-0 items-center gap-2">
                {choice.icon}
                <span className="truncate">{choice.label}</span>
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
