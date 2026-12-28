import type { AutomationValue } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { createContext, type ReactNode, use, useState } from "react";

import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { type InfoGroup, ValueEditor } from "./automationInfos";

/** What the settings of the open step still need, by name, once it has been started. */
export const Missing = createContext<ReadonlyMap<string, string>>(new Map());

/** What a setting still needs, in a sentence under it: no frame, no colour. */
export function StillToFill(props: { readonly name: string | undefined }) {
  const missing = use(Missing);
  const said = props.name === undefined ? undefined : missing.get(props.name);
  return said === undefined ? null : <span className="text-xs text-muted-foreground">{said}</span>;
}

export function Field(props: {
  readonly label: string;
  /** The setting it shows, as publishing names it. */
  readonly name?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">{props.label}</span>
        {props.children}
      </label>
      <StillToFill name={props.name} />
    </div>
  );
}

/** A whole number of at least one: it may be emptied to type another, and is checked on leaving. */
export function NumberField(props: {
  readonly label: string;
  readonly name?: string;
  readonly value: number;
  readonly onChange: (value: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const valid = (text: string) => /^\d+$/.test(text.trim()) && Number(text) >= 1;
  return (
    <Field label={props.label} {...(props.name === undefined ? {} : { name: props.name })}>
      <Input
        type="number"
        min={1}
        value={typed ?? String(props.value)}
        onChange={(event) => {
          setTyped(event.target.value);
          if (valid(event.target.value)) props.onChange(Number(event.target.value));
        }}
        onBlur={() => setTyped(null)}
      />
    </Field>
  );
}

/** One of a list. A value the list does not have shows as it is written: only none is to choose. */
export function Choice<V extends string>(props: {
  readonly label: string;
  /** Its label is said to a screen reader only: the sentence around it says it. */
  readonly bare?: boolean;
  readonly name?: string;
  readonly value: string | undefined;
  readonly options: ReadonlyArray<readonly [V, string]>;
  readonly disabled?: boolean;
  readonly onChange: (value: V) => void;
}) {
  const gt = useGT();
  const said = props.options.find(([option]) => option === props.value)?.[1] ?? props.value ?? "";
  const select = (
    <Select
      value={props.value ?? ""}
      disabled={props.disabled === true}
      onValueChange={(value) => {
        const known = props.options.find(([option]) => option === value);
        if (known !== undefined) props.onChange(known[0]);
      }}
    >
      <SelectTrigger aria-label={props.label}>
        <SelectValue>
          {said === "" ? <span className="text-muted-foreground">{gt`Choose…`}</span> : said}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {props.options.map(([option, label]) => (
          <SelectItem key={option} value={option}>
            {label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
  return props.bare ? (
    <div className="min-w-0 flex-1">{select}</div>
  ) : (
    <Field label={props.label} {...(props.name === undefined ? {} : { name: props.name })}>
      {select}
    </Field>
  );
}

/** What the steps before the open one give, for its fields to insert. */
export const InfoGroups = createContext<ReadonlyArray<InfoGroup>>([]);

/** Whether the open step is only shown, by a device that may not change it or in a proposal. */
export const ReadOnly = createContext(false);

/** Text written by hand, with infos of earlier steps put in as chips: nothing to type but text. */
export function ValueField(props: {
  readonly label: string;
  readonly name?: string;
  readonly value: AutomationValue | undefined;
  readonly multiline?: boolean;
  readonly placeholder?: string;
  readonly onChange: (value: AutomationValue) => void;
}) {
  const groups = use(InfoGroups).flatMap((group) => {
    const infos = group.infos.filter((info) => info.yesNo !== true);
    return infos.length === 0 && group.infos.length > 0 ? [] : [{ ...group, infos }];
  });
  const readOnly = use(ReadOnly);
  return (
    <div className="flex flex-col gap-1.5">
      <ValueEditor
        key={readOnly ? "shown" : "typed"}
        readOnly={readOnly}
        label={props.label}
        value={props.value}
        {...(props.multiline === undefined ? {} : { multiline: props.multiline })}
        {...(props.placeholder === undefined ? {} : { placeholder: props.placeholder })}
        groups={groups}
        onChange={props.onChange}
      />
      <StillToFill name={props.name} />
    </div>
  );
}
