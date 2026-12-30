import { runStyle } from "../designText";
import type { DesignListItem } from "./designLists";

/**
 * The lines of a list, each a block so its text goes on under itself and not under its marker. While
 * it is typed only the markers show, behind the field.
 */
export const DesignListLines = ({
  items,
  hidesText = false,
}: {
  readonly items: ReadonlyArray<DesignListItem>;
  readonly hidesText?: boolean;
}) =>
  items.map(({ parts, style }, index) => (
    <div
      // oxlint-disable-next-line react/no-array-index-key -- a line is known only by its number
      key={index}
      data-design-item
      style={{ ...style, ...(hidesText && { visibility: "visible" }) }}
    >
      {parts.map((run) => (
        <span key={run.id} style={{ ...runStyle(run), ...(hidesText && { visibility: "hidden" }) }}>
          {run.text}
        </span>
      ))}
    </div>
  ));
