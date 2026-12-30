import type { DesignElement, DesignOperation } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { EllipsisIcon, RotateCcwIcon, UnlinkIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon } from "~/components/ui/input-group";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { Textarea } from "~/components/ui/textarea";

import { retype } from "../designChanges";
import { DesignField } from "../DesignFields";
import { textOf } from "../designText";
import type { DesignNode, DesignTree } from "../designTree";
import { DesignSection } from "../style/DesignStyleParts";
import { useUnsentText } from "../useUnsentText";
import { textsIn } from "./designCopies";
import { StateSelect } from "./DesignStatesFields";

/** What can be done with a copy, or with a part of one. */
export interface DesignCopyActions {
  /** A part cannot leave the copy that it is in. Null for one. */
  readonly onDetach: (() => void) | null;
  /** Null when nothing differs from the component. */
  readonly onReset: (() => void) | null;
  /** Shows the component. When it was deleted, puts it back on the page first. */
  readonly original: { readonly isDeleted: boolean; readonly onShow: () => void } | null;
  /** Null when its component has a single look. */
  readonly states: {
    readonly shown: string;
    readonly all: ReadonlyArray<DesignElement>;
    readonly onChoose: (id: string) => void;
  } | null;
}

/** The texts of a copy, and its link with its component. */
export function DesignCopyFields({
  tree,
  node,
  isPart,
  disabled,
  actions: { original, onDetach, states },
  onChange,
}: {
  readonly tree: DesignTree;
  readonly node: DesignNode;
  readonly isPart: boolean;
  readonly disabled: boolean;
  readonly actions: DesignCopyActions;
  readonly onChange: (operations: ReadonlyArray<DesignOperation>) => void;
}) {
  const gt = useGT();
  const texts = node.element.type === "text" ? [node] : textsIn(node);
  return (
    <DesignSection
      title={
        isPart
          ? gt({ context: "an element that a component draws" })`Part of a copy`
          : gt({ context: "of a component, which it follows" })`Linked copy`
      }
      isEmpty={false}
    >
      {states === null ? null : (
        <StateSelect
          label={gt({ context: "of a component, such as normal, hovered or disabled" })`State`}
          value={states.shown}
          states={states.all}
          disabled={disabled}
          onChoose={states.onChoose}
        />
      )}
      {texts.map((text) => {
        const { id, props } = text.element;
        return (
          <CopyText
            key={id}
            name={typeof props.name === "string" && props.name !== "" ? props.name : null}
            text={textOf(props)}
            disabled={disabled}
            onCommit={(next) => onChange(retype(tree, id, props, next))}
          />
        );
      })}
      {original === null ? (
        <p className="text-muted-foreground text-xs">
          <T>Its original is not in this design.</T>
        </p>
      ) : original.isDeleted ? (
        <p className="text-muted-foreground text-xs">
          <T>Its original was deleted. The copy stays as it is.</T>
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-2 *:only:col-span-2">
        {original === null || (original.isDeleted && disabled) ? null : (
          <Button size="sm-multiline" variant="outline" onClick={original.onShow}>
            {original.isDeleted
              ? gt({ context: "the component of a copy, which was deleted" })`Restore the original`
              : gt({ context: "the component of a copy" })`See the original`}
          </Button>
        )}
        {onDetach === null ? null : (
          <Button size="sm-multiline" variant="outline" disabled={disabled} onClick={onDetach}>
            <UnlinkIcon />
            {gt({ context: "a copy from its component" })`Detach`}
          </Button>
        )}
      </div>
    </DesignSection>
  );
}

/** What is done less often with a copy, beside its name. */
export function DesignCopyMenu({
  disabled,
  actions: { onReset },
}: {
  readonly disabled: boolean;
  readonly actions: DesignCopyActions;
}) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button size="icon-xs" variant="ghost-muted" aria-label={gt`More actions for the copy`} />
        }
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem disabled={disabled || onReset === null} onClick={() => onReset?.()}>
          <RotateCcwIcon />
          <T>Back to the original’s settings</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function CopyText({
  name,
  text,
  disabled,
  onCommit,
}: {
  readonly name: string | null;
  readonly text: string;
  readonly disabled: boolean;
  readonly onCommit: (text: string) => void;
}) {
  const gt = useGT();
  const label = name ?? gt({ context: "an element of a drawing" })`Text`;
  // A field of one line would take the others away.
  if (text.includes("\n")) {
    return <LongText key={text} {...{ label, text, disabled, onCommit }} />;
  }
  return (
    <InputGroup>
      <DesignField
        aria-label={label}
        maxLength={100_000}
        disabled={disabled}
        value={text}
        onCommit={onCommit}
      />
      <InputGroupAddon align="inline-end">
        <span aria-hidden className="max-w-24 truncate text-muted-foreground text-xs">
          {label}
        </span>
      </InputGroupAddon>
    </InputGroup>
  );
}

function LongText({
  label,
  text,
  disabled,
  onCommit,
}: {
  readonly label: string;
  readonly text: string;
  readonly disabled: boolean;
  readonly onCommit: (text: string) => void;
}) {
  const commit = (typed: string) => {
    if (typed !== text) onCommit(typed);
  };
  const { field } = useUnsentText(commit);
  return (
    <Textarea
      size="sm"
      rows={2}
      aria-label={label}
      disabled={disabled}
      defaultValue={text}
      {...field}
      onBlur={(event) => commit(event.currentTarget.value)}
    />
  );
}
