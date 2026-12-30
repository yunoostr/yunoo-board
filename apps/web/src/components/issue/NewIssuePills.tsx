import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useAppFrame } from "../new-design/appFrameSlots";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

export interface Choice {
  readonly value: string;
  readonly label: string;
  readonly icon?: ReactNode;
}

export interface ChoiceGroup {
  readonly label?: string;
  readonly choices: ReadonlyArray<Choice>;
}

const pillClass = "max-w-48 min-w-0 shrink-0";

/** The new design has no round buttons. */
const usePillSize = () => (useAppFrame() === null ? "sm-pill" : "sm");

/** The pill's face: the mark, then the name of what is picked. */
function PillFace(props: { readonly icon?: ReactNode; readonly children: ReactNode }) {
  return (
    <>
      {props.icon}
      <span className="truncate">{props.children}</span>
    </>
  );
}

/** One property of the issue, chosen from a menu, in the row under the description. */
export function ChoicePill(props: {
  readonly ariaLabel: string;
  readonly value: string;
  /** What the pill says when nothing is picked. */
  readonly placeholder: string;
  readonly groups: ReadonlyArray<ChoiceGroup>;
  readonly onChange: (value: string) => void;
  readonly icon?: ReactNode;
}) {
  const size = usePillSize();
  const picked = props.groups
    .flatMap((group) => group.choices)
    .find((choice) => choice.value === props.value);
  return (
    <Menu>
      <MenuTrigger
        aria-label={props.ariaLabel}
        render={<Button type="button" variant="outline" size={size} className={pillClass} />}
      >
        <PillFace icon={picked?.icon ?? props.icon}>{picked?.label ?? props.placeholder}</PillFace>
      </MenuTrigger>
      <MenuPopup align="start" className="max-h-80">
        <MenuRadioGroup value={props.value} onValueChange={props.onChange}>
          {props.groups.map((group) => {
            const key = group.label ?? group.choices[0]?.value;
            const items = group.choices.map((choice) => (
              <MenuRadioItem key={choice.value} value={choice.value} closeOnClick>
                <span className="flex items-center gap-2">
                  {choice.icon}
                  <span className="truncate">{choice.label}</span>
                </span>
              </MenuRadioItem>
            ));
            return group.label === undefined ? (
              <MenuGroup key={key}>{items}</MenuGroup>
            ) : (
              <MenuGroup key={key}>
                <MenuGroupLabel>{group.label}</MenuGroupLabel>
                {items}
              </MenuGroup>
            );
          })}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** Several of the tracker's labels, each toggled in place so the menu stays open. */
export function LabelsPill(props: {
  readonly ariaLabel: string;
  readonly placeholder: string;
  readonly options: ReadonlyArray<string>;
  readonly value: ReadonlyArray<string>;
  readonly onChange: (labels: ReadonlyArray<string>) => void;
  readonly icon?: ReactNode;
}) {
  const size = usePillSize();
  return (
    <Menu>
      <MenuTrigger
        aria-label={props.ariaLabel}
        render={<Button type="button" variant="outline" size={size} className={pillClass} />}
      >
        <PillFace icon={props.icon}>
          {props.value.length === 0 ? props.placeholder : props.value.join(", ")}
        </PillFace>
        <ChevronDownIcon aria-hidden className="size-3 opacity-60" />
      </MenuTrigger>
      <MenuPopup align="start" className="max-h-80">
        {props.options.map((name) => (
          <MenuCheckboxItem
            key={name}
            checked={props.value.includes(name)}
            onCheckedChange={(checked) =>
              props.onChange(
                checked ? [...props.value, name] : props.value.filter((entry) => entry !== name),
              )
            }
          >
            {name}
          </MenuCheckboxItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

/** Yunoo keeps any label typed in, comma separated, rather than a set a tracker defines. */
export function TypedLabelsPill(props: {
  readonly ariaLabel: string;
  readonly placeholder: string;
  readonly inputPlaceholder: string;
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly icon?: ReactNode;
}) {
  const size = usePillSize();
  return (
    <Popover>
      <PopoverTrigger
        aria-label={props.ariaLabel}
        render={<Button type="button" variant="outline" size={size} className={pillClass} />}
      >
        <PillFace icon={props.icon}>
          {props.value.trim() === "" ? props.placeholder : props.value}
        </PillFace>
      </PopoverTrigger>
      <PopoverPopup align="start" className="w-64">
        <Input
          autoFocus
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
          placeholder={props.inputPlaceholder}
          aria-label={props.ariaLabel}
        />
      </PopoverPopup>
    </Popover>
  );
}
