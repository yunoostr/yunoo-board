import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { cornerRadii, DESIGN_CORNERS, type DesignCorner } from "@yunoo/shared/designShapes";
import { useGT } from "gt-react";
import { ScanIcon, SquareRoundCornerIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { DesignNumberField, readNumber } from "../DesignFields";

/** The icon has its round corner at the top right. */
const TURNS: Readonly<Record<DesignCorner, string>> = {
  topLeft: "-rotate-90",
  topRight: "",
  bottomRight: "rotate-90",
  bottomLeft: "rotate-180",
};
/** As they are around the box, two on a line. */
const LAID_OUT: ReadonlyArray<DesignCorner> = ["topLeft", "topRight", "bottomLeft", "bottomRight"];

const readRadius = (text: string) => {
  const value = readNumber(text);
  return value === null || value < 0 ? null : value;
};

/** The corners of a box: one number, and one for each on demand or when they differ. */
export function DesignCornerFields({
  element,
  disabled,
  onSet,
}: {
  readonly element: DesignElement;
  readonly disabled: boolean;
  readonly onSet: (props: DesignProps) => void;
}) {
  const gt = useGT();
  const radii = cornerRadii(element.props.corners);
  const isMixed = DESIGN_CORNERS.some((corner) => radii[corner] !== radii.topLeft);
  const [isOpen, setIsOpen] = useState(isMixed);
  const labels: Readonly<Record<DesignCorner, string>> = {
    topLeft: gt`Top left corner`,
    topRight: gt`Top right corner`,
    bottomRight: gt`Bottom right corner`,
    bottomLeft: gt`Bottom left corner`,
  };
  return (
    <>
      <div className="flex items-center gap-1">
        <DesignNumberField
          label={gt`Rounded corners`}
          sign={<SquareRoundCornerIcon />}
          value={isMixed ? null : radii.topLeft}
          read={readRadius}
          disabled={disabled}
          onCommit={(value) =>
            onSet({
              corners:
                value === 0
                  ? null
                  : Object.fromEntries(DESIGN_CORNERS.map((corner) => [corner, value])),
            })
          }
        />
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Each corner`}
          aria-expanded={isOpen}
          data-pressed={isOpen ? "" : undefined}
          onClick={() => setIsOpen(!isOpen)}
        >
          <ScanIcon />
        </Button>
      </div>
      {isOpen ? (
        <div className="col-span-2 grid grid-cols-2 gap-2">
          {LAID_OUT.map((corner) => (
            <DesignNumberField
              key={corner}
              label={labels[corner]}
              sign={<SquareRoundCornerIcon className={cn(TURNS[corner])} />}
              value={radii[corner]}
              read={readRadius}
              disabled={disabled}
              onCommit={(value) => onSet({ corners: { [corner]: value } })}
            />
          ))}
        </div>
      ) : null}
    </>
  );
}
