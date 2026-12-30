import { curveAt, designCurves, readDesignPath } from "@yunoo/shared/designPath";
import { expect, it } from "vite-plus/test";

import { fileOf, treeOf } from "../../../../test/designFile";
import { pencilStroke } from "./drawStroke";

it("keeps the shape of a scribble from its first turn on, with a bounded number of points", () => {
  const tree = treeOf(fileOf());
  const places = Array.from({ length: 40_000 }, (_, index) => ({
    x: index / 40 + 300 * Math.cos(index / 300),
    y: 300 * Math.sin(index / 300),
  }));
  const pencil = { width: 4, isRound: true };
  const stroke = pencilStroke(places[0]!, { id: "line", zoom: 1, pencil });
  for (let from = 1; from < places.length; from += 500) {
    stroke.add(places.slice(from, from + 500));
  }
  const pathOf = (isDone: boolean) => {
    const [made] = stroke.draw(tree, isDone);
    const props = made?.type === "create" ? made.props : {};
    const { x, y, data } = props;
    const offset = { x: Number(x), y: Number(y) };
    return { offset, path: readDesignPath(String(data))! };
  };
  expect(pathOf(false).path[0]!.points.length).toBeLessThanOrEqual(4_001);
  const { offset, path } = pathOf(true);
  const spots = path
    .flatMap(designCurves)
    .flatMap((curve) => Array.from({ length: 401 }, (_, step) => curveAt(curve, step / 400)))
    .map(({ x, y }) => ({ x: x + offset.x, y: y + offset.y }));
  for (const at of [
    ...places.slice(0, 2_000).filter((_, index) => index % 100 === 0),
    places.at(-1)!,
  ]) {
    const nearest = Math.min(...spots.map(({ x, y }) => Math.hypot(x - at.x, y - at.y)));
    expect(nearest).toBeLessThan(3);
  }
});
