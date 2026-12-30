import { pointOfShare } from "../designGeometry";
import { placedOnScreen, zoomed } from "../DesignSelection";
import { type DesignTree, outlinePlace } from "../designTree";
import type { PhoneMarks as Marks } from "./phoneHost";

/** The blue of the computer's canvas, which reads on every drawing. */
const COLOR = "#2f66e6";
const PIN = 24;

/** The outline of what was pressed, and the numbers of the comments, as large at every zoom. */
export function PhoneMarks({ tree, marks }: { readonly tree: DesignTree; readonly marks: Marks }) {
  const selected = marks.selectedId === null ? undefined : tree.nodes.get(marks.selectedId);
  return (
    <>
      {selected === undefined ? null : (
        <div
          data-design-selected={selected.element.id}
          style={{
            position: "absolute",
            outline: `2px solid ${COLOR}`,
            ...placedOnScreen(outlinePlace(tree, selected)),
          }}
        />
      )}
      {marks.pins.map(({ id, elementId, at, number }) => {
        const node = tree.nodes.get(elementId);
        if (node === undefined) return null;
        const { x, y } = pointOfShare(outlinePlace(tree, node), at);
        return (
          <div
            key={id}
            data-design-pin={id}
            style={{
              position: "absolute",
              left: zoomed(x),
              bottom: zoomed(-y),
              width: PIN,
              height: PIN,
              boxSizing: "border-box",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              border: "2px solid #ffffff",
              borderRadius: "999px 999px 999px 0",
              background: COLOR,
              color: "#ffffff",
              font: "600 11px system-ui, sans-serif",
            }}
          >
            {number}
          </div>
        );
      })}
    </>
  );
}
