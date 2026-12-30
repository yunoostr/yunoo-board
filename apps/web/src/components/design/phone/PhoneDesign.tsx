import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";

import { compareDesignSiblings } from "@yunoo/shared/designOrder";

import { observeResize } from "~/lib/observeResize";

import { pointOfShare, shareOfPoint, uprightAround } from "../designGeometry";
import { DesignShape } from "../DesignShape";
import { designTree, nodesAt, outlinePlace, pickedNode } from "../designTree";
import { type DesignPoint, type DesignSize, touches } from "../designView";
import { importedFontsOf } from "../fonts/fontsOfText";
import { importedState } from "../fonts/importedFonts";
import { imageFileOf, imagesOf, showImages } from "../images/imageStore";
import { useDesignFonts } from "../useDesignFonts";
import type { PhoneHost } from "./phoneHost";
import { PhoneMarks, PIN } from "./PhoneMarks";
import { currentScreen, phoneScreens, WHOLE_PAGE } from "./phoneScreens";
import { usePhoneCamera } from "./usePhoneCamera";

/** Past this many bytes, the images of the other pages are let go: a phone has little room. */
const MOST_KEPT = 48 * 1024 * 1024;
/** How far from a tiny element, and from the middle of a pin, a finger still takes it, in pixels. */
const REACH = 16;
const PIN_REACH = 22;

/**
 * A page of a design on a phone: the drawing itself, to look at. What is around it (names, pages,
 * history) belongs to the app.
 */
export function PhoneDesign({ host }: { readonly host: PhoneHost }) {
  const { elements, place, isTrying, marks } = useSyncExternalStore(host.subscribe, host.state);
  const [size, setSize] = useState<DesignSize | null>(null);
  /** Where the fingers went since the app last asked for a place. */
  const [moved, setMoved] = useState<{ readonly since: typeof place; readonly screenId: string }>();
  const owner = useId();
  const fonts = useDesignFonts();
  const pages = [...(elements?.values() ?? [])]
    .filter(({ parentId }) => parentId === null)
    .sort(compareDesignSiblings);
  const page = pages.find(({ id }) => id === place.pageId) ?? pages[0] ?? null;
  const tree = elements === null || page === null ? null : designTree(elements, page.id, fonts);
  const screens = tree === null ? [] : phoneScreens(tree);
  const wantedId = (moved?.since === place ? moved.screenId : place.screenId) ?? WHOLE_PAGE;
  const selected = marks.selectedId === null ? undefined : tree?.nodes.get(marks.selectedId);
  const isWriting = marks.isWriting && tree !== null && selected !== undefined;
  const view =
    size === null || screens.length === 0
      ? null
      : {
          screens,
          currentId: currentScreen({ screens, currentId: wantedId }).id,
          size,
          isTrying,
          focus: isWriting ? uprightAround(outlinePlace(tree, selected)) : null,
        };

  /** What a finger pressed. The pins are over the drawing, the last one on top. */
  const pressed = (point: DesignPoint, zoom: number) => {
    if (tree === null) return;
    const pin = marks.pins.findLast(({ elementId, at }) => {
      const node = tree.nodes.get(elementId);
      if (node === undefined) return false;
      const { x, y } = pointOfShare(outlinePlace(tree, node), at);
      const right = (point.x - x) * zoom - PIN / 2;
      const up = (y - point.y) * zoom - PIN / 2;
      return Math.hypot(right, up) <= PIN_REACH;
    });
    const node = pickedNode(
      tree,
      nodesAt(tree.top, point, REACH / zoom),
      marks.selectedId === null ? [] : [marks.selectedId],
    );
    const share = node === null ? { x: 0, y: 0 } : shareOfPoint(outlinePlace(tree, node), point);
    const within = (value: number) => Math.min(1, Math.max(0, value));
    host.tell({
      type: "pressed",
      elementId: node?.element.id ?? null,
      at: { x: within(share.x), y: within(share.y) },
      pinId: pin?.id ?? null,
    });
  };

  const { viewport, world, over, region, handlers, rested } = usePhoneCamera({
    view,
    onCurrent: (screenId) => setMoved({ since: place, screenId }),
    // While trying, this is the one place that a press on a link between two screens will go through.
    onPress: pressed,
  });

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- measures the page for as long as it is on screen
  useLayoutEffect(() => {
    const box = viewport.current;
    if (box === null) return;
    return observeResize(box, () => {
      if (box.clientWidth > 0 && box.clientHeight > 0) {
        setSize({ width: box.clientWidth, height: box.clientHeight });
      }
    });
  }, [viewport]);

  const goThere = useEffectEvent((_: typeof place) => rested());
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the app asked for a place, and the camera is outside React
  useEffect(() => goThere(place), [place]);
  const focusOn = useEffectEvent((_: string | null) => rested());
  const focused = isWriting ? marks.selectedId : null;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the same, for the element a comment is written on, and back to its screen after
  useEffect(() => focusOn(focused), [focused]);

  const images =
    tree === null ? [] : [...tree.nodes.values()].flatMap(({ element }) => imagesOf(element));
  const imported = importedFontsOf(elements?.values() ?? []);
  const wantedImages = [...new Set(images)].sort().join(" ");
  const wantedFonts = imported.map(({ asset }) => asset).join(" ");
  const ask = useEffectEvent((wantedImages: string, wantedFonts: string) => {
    const names = (list: string) => (list === "" ? [] : list.split(" "));
    const leave = showImages(owner, names(wantedImages), MOST_KEPT);
    const assets = [
      ...names(wantedImages).filter((asset) => imageFileOf(asset) === null),
      ...names(wantedFonts).filter((asset) => importedState(asset) !== "ready"),
    ];
    host.tell({ type: "wants", assets });
    return leave;
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- asks the app for the files of the page that is shown
  useEffect(() => ask(wantedImages, wantedFonts), [wantedImages, wantedFonts]);

  const shown = {
    pageId: page?.id ?? null,
    screens: screens.filter(({ id }) => id !== WHOLE_PAGE).map(({ id, name }) => ({ id, name })),
    screenId: view === null || view.currentId === WHOLE_PAGE ? null : view.currentId,
  };
  const say = useEffectEvent(() => {
    if (elements !== null) host.tell({ type: "shown", ...shown });
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the app writes the name of the screen around this page
  useEffect(() => say(), [JSON.stringify(shown), elements === null]);

  const current = view === null ? null : currentScreen(view).rect;
  // Trying, a screen above or under this one would show in the room it leaves.
  const isAside = (id: string) => {
    const rect = screens.find((screen) => screen.id === id)?.rect;
    if (!isTrying || current === null || current.height === 0) return false;
    return (
      rect === undefined ||
      rect.y >= current.y + current.height ||
      rect.y + rect.height <= current.y
    );
  };
  return (
    <div ref={viewport} data-design-phone="" {...handlers}>
      <div ref={world}>
        {region === null
          ? null
          : (tree?.top ?? [])
              .filter(({ element, ink }) => touches(region, ink) && !isAside(element.id))
              .map((node) => (
                <DesignShape key={node.element.id} node={node} isOnPage writingId={null} />
              ))}
      </div>
      <div ref={over}>
        {tree === null || isTrying ? null : <PhoneMarks tree={tree} marks={marks} />}
      </div>
    </div>
  );
}
