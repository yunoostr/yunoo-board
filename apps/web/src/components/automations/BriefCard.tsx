import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { Link } from "@tanstack/react-router";
import type { EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle } from "../ui/popover";
import type { BriefSkills } from "./briefSkills";

/** A badge that was pressed, at its place in the brief. */
export interface OpenedBadge {
  /** Its own for each press: a card that closes late does not close the next one. */
  readonly id: number;
  readonly kind: "skill" | "file" | "page";
  readonly name: string;
  /** Of a link to a page. */
  readonly address: string | null;
  readonly pos: number;
}

/** What a badge of the brief is, and what can be done with it. */
export function BriefCard(props: {
  readonly badge: OpenedBadge;
  /** Where it is by now: what draws it is replaced as the caret comes and goes. */
  readonly anchor: PopoverPrimitive.Positioner.Props["anchor"];
  readonly skills: BriefSkills;
  /** What is wrong with it, in a sentence; undefined when nothing is known to be. */
  readonly wrong: string | undefined;
  readonly environmentId: EnvironmentId | null;
  /** Null while the brief is only read. */
  readonly onRemove: (() => void) | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const { badge, environmentId, skills } = props;
  const { address, kind, name } = badge;
  const said = props.wrong ?? (kind === "skill" ? skills.saidOf(name) : (address ?? name));
  return (
    <Popover open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <PopoverPopup
        anchor={props.anchor}
        align="start"
        className="w-75"
        padding="compact"
        // The text keeps the focus: what was pressed is only shown.
        initialFocus={false}
        finalFocus={false}
      >
        <PopoverTitle className="wrap-anywhere">
          {kind === "file" ? name.replace(/^.*[/\\]/, "") : name}
        </PopoverTitle>
        {said === "" ? null : (
          <p className="mt-1.5 max-h-40 overflow-y-auto text-sm text-muted-foreground wrap-anywhere">
            {said}
          </p>
        )}
        <div className="mt-2.5 flex flex-wrap gap-1.5 empty:hidden">
          {kind === "skill" && skills.isInAtelier(name) && environmentId !== null ? (
            <Button
              variant="outline"
              size="xs"
              render={
                <Link
                  to="/atelier/skills/$name"
                  params={{ name }}
                  search={{ env: environmentId }}
                />
              }
            >
              {gt`See the skill`}
            </Button>
          ) : null}
          {kind === "file" && props.wrong === undefined ? (
            <Button variant="outline" size="xs" onClick={() => copyToClipboard(name, undefined)}>
              {isCopied ? gt`Copied` : gt`Copy path`}
            </Button>
          ) : null}
          {address === null ? null : (
            <Button
              variant="outline"
              size="xs"
              render={<a href={address} target="_blank" rel="noreferrer noopener" />}
            >
              {gt`Open link`}
            </Button>
          )}
          {props.onRemove !== null && props.wrong !== undefined ? (
            <Button variant="outline" size="xs" onClick={props.onRemove}>
              {gt({ context: "verb, takes a name out of a text" })`Take out`}
            </Button>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
