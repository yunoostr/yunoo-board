import type { DesignElements } from "@yunoo/client-runtime/state/design";
import type { DesignTarget, EnvironmentId, ScopedThreadRef } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import {
  type CSSProperties,
  startTransition,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { StillBotAvatar } from "~/components/bots/BotAvatar";
import { useBotsOf } from "~/state/bots";
import { designEnvironment } from "~/state/design";
import { useEnvironmentQuery } from "~/state/query";

import { useCombining } from "../combine/useCombining";
import { colorOf, DesignBotsContext } from "../cursor/DesignBots";
import { handOf } from "../cursor/cursorSpots";
import { DesignCursors } from "../cursor/DesignCursors";
import type { DesignCameraStore } from "../designCameras";
import { pageName } from "../DesignPages";
import { DesignShape } from "../DesignShape";
import { designTree } from "../designTree";
import { type DesignCamera, touches, visibleRect } from "../designView";
import { useDesignFontFiles } from "../fonts/useDesignFontFiles";
import { useLoadedImages } from "../images/imageFiles";
import { useDesignFonts } from "../useDesignFonts";
import { type FollowedHand, useFollowedHand, useIsDesignWorkBeside } from "./designMiniViews";
import { miniFrame } from "./miniFrame";
import { openFollowedDesign } from "./openDesign";

const NO_ELEMENTS: DesignElements = new Map();
/** With the line under it, in pixels. */
const TITLE_HEIGHT = 29;
/** Between two drawings, in milliseconds: a bot can make ten changes in that time. */
const PAUSE = 200;

/** `value` as it was at most `PAUSE` ago, so what draws it does not draw each step. */
function useSpaced<Value>(value: Value): Value {
  const [shown, setShown] = useState(value);
  const since = useRef(0);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timer that keeps the drawing of a busy bot from taking the time of the page
  useEffect(() => {
    if (value === shown) return;
    const wait = Math.max(0, since.current + PAUSE - performance.now());
    const timer = setTimeout(() => {
      since.current = performance.now();
      startTransition(() => setShown(() => value));
    }, wait);
    return () => clearTimeout(timer);
  }, [shown, value]);
  return shown;
}

/** What a bot of the chat draws, as it draws it. A click opens the design there. */
export function DesignMiniView({
  threadRef,
  width,
  height,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly width: number;
  readonly height: number;
}) {
  const hand = useFollowedHand(threadRef);
  if (hand === null) return null;
  return (
    // Another assistant can draw in another file.
    <FollowedDesign
      key={hand.threadId}
      threadRef={threadRef}
      hand={hand}
      width={width}
      height={height}
    />
  );
}

function FollowedDesign({
  threadRef,
  hand,
  width,
  height,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly hand: FollowedHand;
  readonly width: number;
  readonly height: number;
}) {
  const gt = useGT();
  const { environmentId } = threadRef;
  const isWorking = useIsDesignWorkBeside(threadRef);
  const file = useEnvironmentQuery(
    designEnvironment.file({
      environmentId,
      input: { target: { type: "thread", threadId: hand.threadId } },
    }),
  );
  const elements = useSpaced(file.data?.elements ?? null);
  const page = elements?.get(hand.pageId);
  const name = page === undefined ? null : (pageName(page) ?? gt`Untitled`);
  const bot = useBotsOf(environmentId).bots.find(({ id }) => id === hand.botId);
  // Just drawn on a new page: the next drawing has it.
  const isGone = elements !== null && page === undefined && !isWorking;
  return (
    <button
      type="button"
      className="flex size-full cursor-pointer flex-col bg-background text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      aria-label={name === null ? gt`Open Design` : gt`Open ${{ name }} in Design`}
      onClick={() => openFollowedDesign(threadRef)}
    >
      <span
        className="flex w-full shrink-0 items-center gap-1.5 border-border/60 border-b ps-3 pe-7 text-xs"
        style={{ height: TITLE_HEIGHT }}
      >
        <span className="shrink-0 font-medium">
          <T>Design</T>
        </span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{name}</span>
        {bot === undefined ? null : (
          <span className="flex min-w-0 max-w-2/5 shrink-0 items-center gap-1 text-muted-foreground">
            <StillBotAvatar environmentId={environmentId} bot={bot} size={16} />
            <span className="truncate">{bot.name}</span>
          </span>
        )}
      </span>
      {isGone || (elements === null && file.error !== null) ? (
        <span className="flex w-full flex-1 items-center justify-center px-4 text-center text-muted-foreground text-xs">
          {isGone ? <T>This page was deleted</T> : <T>The design could not be opened</T>}
        </span>
      ) : elements === null ? null : (
        <MiniDrawing
          environmentId={environmentId}
          elements={elements}
          hand={hand}
          bot={isWorking && bot !== undefined ? { name: bot.name, color: colorOf(bot) } : null}
          width={width}
          height={height - TITLE_HEIGHT}
        />
      )}
    </button>
  );
}

/** It only says where the drawing is looked at from: nobody moves it. */
function miniCamera(): DesignCameraStore {
  let camera: DesignCamera | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => camera,
    isMoving: () => false,
    set: (next) => {
      camera = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function MiniDrawing({
  environmentId,
  elements,
  hand,
  bot,
  width,
  height,
}: {
  readonly environmentId: EnvironmentId;
  readonly elements: DesignElements;
  readonly hand: FollowedHand;
  /** Null once it left. */
  readonly bot: { readonly name: string; readonly color: string } | null;
  readonly width: number;
  readonly height: number;
}) {
  const target: DesignTarget = { type: "thread", threadId: hand.threadId };
  const { pageId, elementId, threadId, count } = hand;
  const fonts = useDesignFonts();
  useDesignFontFiles(environmentId, target, elements);
  const tree = useCombining(pageId, () => designTree(elements, pageId, fonts));
  useLoadedImages({ environmentId, target }, tree);
  const [camera] = useState(miniCamera);
  const size = { width, height };
  // The last place stays in view when what was there is gone.
  const [last, setLast] = useState({ pageId, elementId });
  if ((last.elementId !== elementId || last.pageId !== pageId) && elements.has(elementId)) {
    setLast({ pageId, elementId });
  }
  const view = miniFrame(tree, last.pageId === pageId ? last.elementId : pageId, size);
  const { x = 0, y = 0, zoom = 1 } = view ?? {};
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the hand moves outside React, and is told where the drawing is looked at from
  useLayoutEffect(() => {
    camera.set({ x, y, zoom });
  }, [camera, x, y, zoom]);
  const seen = visibleRect({ x, y, zoom }, size);
  const origin = `translate(${width / 2 - x * zoom}px, ${height / 2 - y * zoom}px)`;
  return (
    <span
      aria-hidden
      inert
      data-design-mini
      className="relative block w-full flex-1 overflow-hidden bg-sidebar-control-surface contain-strict dark:bg-sidebar/50"
    >
      <span
        className="pointer-events-none absolute top-0 left-0 block size-0 origin-top-left"
        style={{ transform: `${origin} scale(${zoom})` }}
      >
        {tree.top
          .filter(({ ink }) => touches(ink, seen))
          .map((node) => (
            <DesignShape key={node.element.id} node={node} isOnPage writingId={null} />
          ))}
      </span>
      <span
        className="pointer-events-none absolute top-0 left-0 block size-0"
        style={{ transform: origin, "--design-zoom": zoom } as CSSProperties}
      >
        <DesignBotsContext
          value={{
            bots:
              bot === null
                ? []
                : [{ ...bot, threadId, hand: handOf(hand.gesture), count, elementId, pageId }],
            elements,
            removed: NO_ELEMENTS,
            shownPageId: pageId,
            camera,
          }}
        >
          <DesignCursors />
        </DesignBotsContext>
      </span>
    </span>
  );
}
