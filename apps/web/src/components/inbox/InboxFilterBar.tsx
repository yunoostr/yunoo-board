import { T, useGT } from "gt-react";
import { ChevronDownIcon, SearchIcon } from "lucide-react";

import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import {
  Menu,
  MenuCheckboxItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../ui/menu";
import { INBOX_GROUP_BY, type InboxGroupBy, type InboxKind } from "./inbox.logic";

interface Option<Value extends string> {
  readonly value: Value;
  readonly label: string;
}

function FilterMenu<Value extends string>(props: {
  label: string;
  options: ReadonlyArray<Option<Value>>;
  selected: ReadonlyArray<Value>;
  onChange: (next: ReadonlyArray<Value>) => void;
}) {
  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline" size="sm" />}>
        {props.label}
        {props.selected.length === 0 ? null : (
          <span className="tabular-nums text-muted-foreground">{props.selected.length}</span>
        )}
        <ChevronDownIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="start" className="max-h-80">
        {props.options.map((option) => (
          <MenuCheckboxItem
            key={option.value}
            checked={props.selected.includes(option.value)}
            onCheckedChange={(checked) =>
              props.onChange(
                checked
                  ? [...props.selected, option.value]
                  : props.selected.filter((value) => value !== option.value),
              )
            }
          >
            {option.label}
          </MenuCheckboxItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

export function InboxFilterBar(props: {
  search: string;
  onSearch: (search: string) => void;
  bots: { selected: ReadonlyArray<string>; options: ReadonlyArray<Option<string>> };
  onBots: (next: ReadonlyArray<string>) => void;
  projects: { selected: ReadonlyArray<string>; options: ReadonlyArray<Option<string>> };
  onProjects: (next: ReadonlyArray<string>) => void;
  types: { selected: ReadonlyArray<InboxKind>; options: ReadonlyArray<Option<InboxKind>> };
  onTypes: (next: ReadonlyArray<InboxKind>) => void;
  /** Null on the tabs where grouping does nothing. */
  groupBy: InboxGroupBy | null;
  onGroupBy: (groupBy: InboxGroupBy) => void;
  filtered: boolean;
  onClear: () => void;
}) {
  const gt = useGT();
  const groupLabels: Record<InboxGroupBy, string> = {
    type: gt`Type`,
    bot: gt`Bot`,
    project: gt`Project`,
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <InputGroup className="w-56 max-w-full">
        <InputGroupAddon>
          <SearchIcon aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          value={props.search}
          onChange={(event) => props.onSearch(event.currentTarget.value)}
          placeholder={gt`Search`}
          aria-label={gt`Search the inbox`}
        />
      </InputGroup>
      <FilterMenu label={gt`Bots`} {...props.bots} onChange={props.onBots} />
      <FilterMenu label={gt`Projects`} {...props.projects} onChange={props.onProjects} />
      <FilterMenu label={gt`Types`} {...props.types} onChange={props.onTypes} />
      {props.filtered ? (
        <Button variant="ghost" size="sm" onClick={props.onClear}>
          <T>Clear filters</T>
        </Button>
      ) : null}
      {props.groupBy === null ? null : (
        <Menu>
          <MenuTrigger render={<Button variant="outline" size="sm" className="ms-auto" />}>
            <T>Group by</T>
            <span className="text-muted-foreground">{groupLabels[props.groupBy]}</span>
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuRadioGroup
              value={props.groupBy}
              onValueChange={(value) => {
                const next = INBOX_GROUP_BY.find((groupBy) => groupBy === value);
                if (next !== undefined) props.onGroupBy(next);
              }}
            >
              {INBOX_GROUP_BY.map((groupBy) => (
                <MenuRadioItem key={groupBy} value={groupBy} closeOnClick>
                  {groupLabels[groupBy]}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>
      )}
    </div>
  );
}
