import type { DesignElement } from "@yunoo/contracts";
import {
  type DesignDirection,
  type DesignLink,
  designLinkOf,
  type DesignMove,
  type DesignTrial as Trial,
  goBack,
  openScreen,
  screenBefore,
  shownScreen,
  startScreen,
  startTrial,
  trialAmong,
} from "@yunoo/shared/designScreens";
import { T, useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

import { boxAt, PAGE_SPACE, placeIn, uprightAround } from "../designGeometry";
import { DESIGN_PRESETS } from "../designPresets";
import { DesignShape } from "../DesignShape";
import { layerName } from "../designText";
import { type DesignNode, type DesignTree, outlinePlace, spaceOf } from "../designTree";
import type { DesignSize } from "../designView";
import { type DesignImageSource, useLoadedImages } from "../images/imageFiles";
import { DesignSelect } from "../style/DesignStyleParts";
import { linkedAmong, screensOf } from "./designLinks";
import { useScreenName } from "./useScreenName";

const DEVICES = DESIGN_PRESETS.find(({ id }) => id === "screens")!.presets;
/** No device: as large as the screen itself. */
const OWN_SIZE = "own";
/** The one a screen is drawn for. */
const deviceFor = ({ element, box }: DesignNode) =>
  (
    DEVICES.find(({ id }) => id === element.props.preset) ??
    DEVICES.find(({ width }) => width === box.width)
  )?.id ?? OWN_SIZE;

/** Around the screen of the device, in its own units. */
const EDGE = 12;
/** Left free around the device, on screen. */
const MARGIN = { x: 24, y: 56 };

/** The page as an app: a tap on a linked element opens its screen. Nothing here changes the file. */
export function DesignTrial({
  tree,
  page,
  source,
  onQuit,
}: {
  readonly tree: DesignTree;
  readonly page: DesignElement;
  readonly source: DesignImageSource | null;
  readonly onQuit: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nameOf = useScreenName();
  useLoadedImages(source, tree);
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<DesignSize | null>(null);
  const screens = screensOf(tree);
  const elements = screens.map(({ element }) => element);
  const start = startScreen(page, elements);
  const [trial, setTrial] = useState<Trial | null>(() =>
    start === undefined ? null : startTrial(start.id),
  );
  const [chosen, setChosen] = useState<string | null>(null);
  /** The last tap was on a link that opens nothing. */
  const [isBroken, setIsBroken] = useState(false);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- measures the room for the device, and gives the keys to the trial that just opened
  useLayoutEffect(() => {
    const element = stage.current;
    if (element === null) return;
    element.focus({ preventScroll: true });
    return observeResize(element, () =>
      setRoom({ width: element.clientWidth, height: element.clientHeight }),
    );
  }, []);

  const now =
    trial === null
      ? start === undefined
        ? null
        : startTrial(start.id)
      : trialAmong(trial, elements, start);
  const screenAt = (id: string | null) => screens.find(({ element }) => element.id === id);
  const shown = now === null ? undefined : screenAt(shownScreen(now));
  const first = start === undefined ? undefined : screenAt(start.id);
  const before = now === null ? undefined : screenAt(screenBefore(now));
  const leaving =
    now?.leaving == null || now.leaving.transition === "none"
      ? undefined
      : screenAt(now.leaving.screen);
  const go = (next: Trial) => {
    // What was pressed goes away with its screen: Tab then starts with the new one.
    stage.current?.focus({ preventScroll: true });
    setIsBroken(false);
    setTrial(next);
  };
  const open = (link: DesignLink) => {
    if (now === null) return;
    if (screenAt(link.to) === undefined) setIsBroken(true);
    else go(openScreen(now, link));
  };
  const deviceId = chosen ?? (first === undefined ? OWN_SIZE : deviceFor(first));
  const device = DEVICES.find(({ id }) => id === deviceId);
  const view: DesignSize = device ?? shown?.box ?? { width: 1, height: 1 };
  const scale =
    room === null
      ? null
      : Math.max(
          0.01,
          Math.min(
            1,
            (room.width - 2 * MARGIN.x) / (view.width + 2 * EDGE),
            (room.height - 2 * MARGIN.y) / (view.height + 2 * EDGE),
          ),
        );
  const backName = before === undefined ? null : nameOf(before.element);
  return (
    <section
      aria-label={gt({ context: "going through the screens of a design" })`Trial`}
      data-design-trial
      className="absolute inset-0 z-30 flex flex-col bg-background"
      onKeyDown={(event) => {
        // The list of devices is a portal, whose keys React hands over too.
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        event.stopPropagation();
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        onQuit();
      }}
    >
      <header className="grid h-11 shrink-0 grid-cols-[1fr_minmax(0,auto)_1fr] items-center gap-2 border-border border-y px-2">
        <Button size="sm" variant="ghost" className="justify-self-start" onClick={onQuit}>
          <XIcon />
          <T>Quit the trial</T>
        </Button>
        <p role="status" className="truncate font-medium text-sm">
          {shown === undefined ? null : nameOf(shown.element)}
        </p>
        <div className="flex min-w-0 items-center gap-1 justify-self-end">
          <Button
            size="sm"
            variant="ghost-muted"
            disabled={now === null || start === undefined}
            aria-label={gt`Restart`}
            onClick={() => {
              if (now !== null && start !== undefined) go(startTrial(start.id, now.turn + 1));
            }}
          >
            <RotateCcwIcon />
            <span className="@max-[40rem]/design:hidden">
              <T context="a trial, from its first screen">Restart</T>
            </span>
          </Button>
          <DesignSelect
            label={gt`Device`}
            value={deviceId}
            choices={[
              ...DEVICES.map(({ id, label }) => ({ value: id, label: messages(label) })),
              { value: OWN_SIZE, label: gt`Size of the screen` },
            ]}
            disabled={first === undefined}
            onChoose={setChosen}
          />
        </div>
      </header>
      <div
        ref={stage}
        tabIndex={-1}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-sidebar-control-surface outline-none dark:bg-sidebar/50"
      >
        {shown === undefined || now === null ? (
          <p className="px-4 text-center text-muted-foreground text-sm">
            <T>There is no screen left on this page.</T>
          </p>
        ) : scale === null ? null : (
          <div
            className="shrink-0"
            style={{
              width: (view.width + 2 * EDGE) * scale,
              height: (view.height + 2 * EDGE) * scale,
            }}
          >
            <div
              className="origin-top-left bg-black shadow-lg"
              style={{
                width: view.width + 2 * EDGE,
                height: view.height + 2 * EDGE,
                padding: EDGE,
                borderRadius: deviceId === "phone" || deviceId === "watch" ? 52 : 20,
                transform: `scale(${scale})`,
              }}
            >
              <div
                // Its own layer, so what slides is cut by the round corners.
                className="relative isolate size-full overflow-hidden bg-white"
                style={{ borderRadius: deviceId === "phone" || deviceId === "watch" ? 40 : 8 }}
              >
                {leaving === undefined ? null : (
                  <TrialScreen
                    key={`${now.turn - 1} ${leaving.element.id}`}
                    tree={tree}
                    screen={leaving}
                    width={view.width}
                    move={now.leaving}
                    isLeaving
                    onOpen={open}
                  />
                )}
                <TrialScreen
                  key={`${now.turn} ${shown.element.id}`}
                  tree={tree}
                  screen={shown}
                  width={view.width}
                  move={now.leaving}
                  onOpen={open}
                />
              </div>
            </div>
          </div>
        )}
        <div className="absolute inset-x-4 bottom-3 flex items-center justify-end gap-3">
          <p role="alert" className="min-w-0 flex-1 text-sm text-warning-foreground">
            {isBroken ? <T>The screen of this link is not on this page any more.</T> : null}
          </p>
          {backName === null || now === null ? null : (
            <Button
              size="sm"
              variant="outline"
              aria-label={gt`Back to ${{ name: backName }}`}
              className="max-w-full"
              onClick={() => go(goBack(now))}
            >
              <ArrowLeftIcon />
              <span className="truncate">{backName}</span>
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

/** Where a screen comes from, for each side it slides to. */
const COMES_FROM: Readonly<Record<DesignDirection, string>> = {
  left: "starting:translate-x-full",
  right: "starting:-translate-x-full",
  up: "starting:translate-y-full",
  down: "starting:-translate-y-full",
};
const GOES_TO: Readonly<Record<DesignDirection, string>> = {
  left: "-translate-x-full",
  right: "translate-x-full",
  up: "-translate-y-full",
  down: "translate-y-full",
};
const motionOf = ({ transition, direction }: DesignMove, isLeaving: boolean) =>
  cn(
    "ease-in-out motion-reduce:transition-none",
    // It stays seen as long as the other one takes to come.
    isLeaving
      ? cn(
          "invisible transition-[visibility,translate]",
          transition === "slide" && GOES_TO[direction],
        )
      : transition === "fade"
        ? "transition-opacity starting:opacity-0"
        : cn("transition-[translate]", COMES_FROM[direction]),
  );

/** One screen in the device, as wide as it is. What goes past its bottom is scrolled to. */
function TrialScreen({
  tree,
  screen,
  width,
  move,
  isLeaving = false,
  onOpen,
}: {
  readonly tree: DesignTree;
  readonly screen: DesignNode;
  readonly width: number;
  /** How it comes or leaves, or null when it is simply there. */
  readonly move: DesignMove | null;
  readonly isLeaving?: boolean;
  readonly onOpen: (link: DesignLink) => void;
}) {
  const gt = useGT();
  const { element, box } = screen;
  const ratio = width / Math.max(1, box.width);
  const size = { width: box.width, height: box.height };
  const flat: DesignNode = {
    ...screen,
    // Hidden on the page, a screen can still be opened.
    element: { ...element, props: { ...element.props, hidden: false } },
    box: { x: 0, y: 0, ...size, rotation: 0 },
  };
  const inside = spaceOf(tree, element.id);
  const links = linkedAmong([flat])
    .map(({ node, link }) => {
      const place = node === flat ? null : boxAt(inside, outlinePlace(tree, node));
      return { node, link, box: place ?? flat.box };
    })
    // Tab goes through them as they are read.
    .toSorted((one, other) => {
      const [a, b] = [one, other].map(({ box }) => uprightAround(placeIn(PAGE_SPACE, box)));
      return a!.y - b!.y || a!.x - b!.x;
    });
  const isAnimated = move !== null && move.transition !== "none";
  /** The link of what is under the pointer, or of the nearest element around it. */
  const linkAt = (target: EventTarget): DesignLink | null => {
    let at = target instanceof Element ? target.closest("[data-design-element]") : null;
    while (at !== null) {
      const id = at.getAttribute("data-design-element")!;
      const link = designLinkOf(tree.nodes.get(id)?.element.props ?? {});
      if (link !== null) return link;
      at = at.parentElement?.closest("[data-design-element]") ?? null;
    }
    return null;
  };
  return (
    <div
      data-design-trial-screen={isLeaving ? undefined : element.id}
      inert={isLeaving}
      className={cn(
        "absolute inset-0 select-none overflow-y-auto overflow-x-hidden",
        isAnimated && motionOf(move, isLeaving),
      )}
      style={isAnimated ? { transitionDuration: `${move.duration}ms` } : undefined}
    >
      {/* The keys have buttons of their own below, one for each link. */}
      <div
        className="relative overflow-hidden"
        style={{ width, height: box.height * ratio }}
        onClick={(event) => {
          const link = linkAt(event.target);
          if (link !== null) onOpen(link);
        }}
        onPointerOver={(event) => {
          event.currentTarget.style.cursor = linkAt(event.target) === null ? "" : "pointer";
        }}
      >
        <div
          className="absolute top-0 left-0 origin-top-left"
          style={{ ...size, transform: `scale(${ratio})` }}
        >
          <DesignShape node={flat} writingId={null} />
          {links.map(({ node, link, box: place }) => (
            <button
              key={node.element.id}
              type="button"
              aria-label={nameIn(node) ?? gt({ context: "an element that opens a screen" })`Link`}
              // The pointer goes by what is drawn: another element may be over this one.
              className="pointer-events-none absolute rounded-sm outline-none focus-visible:ring-4 focus-visible:ring-primary focus-visible:ring-inset"
              style={buttonStyle(place)}
              onClick={() => onOpen(link)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

const buttonStyle = ({ x, y, width, height, rotation }: DesignNode["box"]): CSSProperties => ({
  left: x,
  top: y,
  width,
  height,
  ...(rotation !== 0 && { transform: `rotate(${rotation}deg)` }),
});

/** What an element is called, or else the first text in it. */
function nameIn({ element, children }: DesignNode): string | null {
  const text = (nodes: ReadonlyArray<DesignNode>): string | null => {
    for (const node of nodes) {
      const found = node.element.type === "text" ? layerName(node.element) : text(node.children);
      if (found !== null) return found;
    }
    return null;
  };
  return layerName(element) ?? text(children);
}
