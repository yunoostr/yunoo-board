import type { DesignElement, DesignProps } from "@yunoo/contracts";
import {
  DESIGN_TRANSITIONS,
  type DesignDirection,
  designLinkOf,
  type DesignTransition,
} from "@yunoo/shared/designScreens";
import { T, useGT } from "gt-react";
import { PlayIcon, TimerIcon, Trash2Icon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";

import { DesignNumberField, readNumber } from "../DesignFields";
import { addButton, DesignSection, DesignSelect } from "../style/DesignStyleParts";
import { useScreenName } from "./useScreenName";

const LONGEST = 10_000;
/** What was typed as a duration in milliseconds, or null when it is none. */
const readDuration = (text: string): number | null => {
  const value = readNumber(text.replace(/[^\d.,-]/g, ""));
  return value === null || value < 0 || value > LONGEST ? null : Math.round(value);
};

/** What a tap on the selected element does when the page is tried. */
export function DesignLinkFields({
  element,
  screens,
  next,
  disabled,
  onSet,
}: {
  readonly element: DesignElement;
  /** The screens it may open: all but the one it is in. */
  readonly screens: ReadonlyArray<DesignElement>;
  /** The one a new link opens. */
  readonly next: DesignElement | undefined;
  readonly disabled: boolean;
  readonly onSet: (props: DesignProps) => void;
}) {
  const gt = useGT();
  const nameOf = useScreenName();
  const link = designLinkOf(element.props);
  if (link === null && next === undefined) return null;
  const set = (settings: DesignProps) => onSet({ link: settings });
  const isBroken = link !== null && !screens.some(({ id }) => id === link.to);
  const transitions: Readonly<Record<DesignTransition, string>> = {
    none: gt({ context: "how a screen takes the place of another" })`None`,
    fade: gt({ context: "how a screen takes the place of another" })`Fade`,
    slide: gt({ context: "how a screen takes the place of another" })`Slide`,
  };
  const directions: ReadonlyArray<{ readonly value: DesignDirection; readonly label: string }> = [
    { value: "left", label: gt({ context: "where a screen slides to" })`To the left` },
    { value: "right", label: gt({ context: "where a screen slides to" })`To the right` },
    { value: "up", label: gt({ context: "where a screen slides to" })`Upwards` },
    { value: "down", label: gt({ context: "where a screen slides to" })`Downwards` },
  ];
  return (
    <DesignSection
      title={gt({ context: "what a tap on an element does" })`On tap`}
      isEmpty={link === null}
      action={
        disabled ? null : link === null ? (
          addButton(gt`Link to a screen`, { onClick: () => set({ to: next!.id }) })
        ) : (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Remove the link`}
            onClick={() => onSet({ link: null })}
          >
            <Trash2Icon />
          </Button>
        )
      }
    >
      {link === null ? null : (
        <div className="flex flex-col gap-2 text-sm">
          <DesignSelect
            label={gt`Screen to open`}
            value={link.to}
            choices={[
              ...(isBroken ? [{ value: link.to, label: gt`Missing screen` }] : []),
              ...screens.map((screen) => {
                const name = nameOf(screen);
                return { value: screen.id as string, label: gt`Opens ${{ name }}` };
              }),
            ]}
            disabled={disabled}
            onChoose={(to) => set({ to })}
          />
          {isBroken ? (
            <p className="text-warning-foreground text-xs">
              <T>This screen is not on this page any more: a tap opens nothing.</T>
            </p>
          ) : null}
          <ToggleGroup<DesignTransition>
            aria-label={gt({ context: "how a screen takes the place of another" })`Transition`}
            className="w-full"
            disabled={disabled}
            value={[link.transition]}
            onValueChange={([transition]) => {
              if (transition !== undefined) set({ transition });
            }}
          >
            {DESIGN_TRANSITIONS.map((transition) => (
              <Toggle key={transition} value={transition} className="min-w-0 flex-1">
                {transitions[transition]}
              </Toggle>
            ))}
          </ToggleGroup>
          {link.transition === "none" ? null : (
            <div className="grid grid-cols-2 gap-2">
              <DesignNumberField
                label={gt`Duration of the transition`}
                sign={<TimerIcon />}
                value={link.duration}
                read={readDuration}
                show={(shown) => gt`${{ value: String(shown) }} ms`}
                disabled={disabled}
                onCommit={(duration) => set({ duration })}
              />
              {link.transition === "slide" ? (
                <DesignSelect
                  label={gt`Direction of the slide`}
                  value={link.direction}
                  choices={directions}
                  disabled={disabled}
                  onChoose={(direction) => set({ direction })}
                />
              ) : null}
            </div>
          )}
        </div>
      )}
    </DesignSection>
  );
}

/** Whether a trial starts with the selected screen. */
export function DesignStartField({
  isStart,
  disabled,
  onChoose,
}: {
  readonly isStart: boolean;
  readonly disabled: boolean;
  readonly onChoose: () => void;
}) {
  return isStart ? (
    <p className="flex h-7 items-center gap-2 text-muted-foreground text-xs">
      <PlayIcon className="size-3.5 text-primary" />
      <T>A trial starts with this screen</T>
    </p>
  ) : (
    <Button size="sm" variant="outline" disabled={disabled} onClick={onChoose}>
      <PlayIcon />
      <T>Start the trial here</T>
    </Button>
  );
}
