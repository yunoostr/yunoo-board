import { type PointerEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import {
  contains,
  type DesignCamera,
  type DesignPoint,
  type DesignRect,
  fromMiddle,
  grown,
  panned,
  pointAt,
  visibleRect,
} from "../designView";
import { atRest, atRestNow, type PhoneView, released, zoomLimits } from "./phoneScreens";

const ANIMATION = 260;
/** A finger that moves less than this only pressed. */
const SLIP = 8;
const LONG_PRESS = 500;
/** Two presses this close are one double press: in milliseconds, and in pixels. */
const DOUBLE = { within: 300, around: 32 };
/** What counts for the speed at the end of a movement, in milliseconds. */
const LAST = 90;

interface Movement {
  readonly from: DesignPoint;
  readonly since: number;
  hasMoved: boolean;
  /** Where the fingers were, the last ones. */
  trail: ReadonlyArray<DesignPoint & { readonly at: number }>;
}

/**
 * Moves the drawing under the fingers. As on the computer's canvas, the camera is outside React: only
 * what comes into view is drawn.
 */
export function usePhoneCamera({
  view,
  onCurrent,
  onPress,
}: {
  /** Null while there is nothing to look at. */
  readonly view: PhoneView | null;
  readonly onCurrent: (screenId: string) => void;
  readonly onPress: (point: DesignPoint, zoom: number) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  /** Over the drawing, in pixels of the phone: what is in it does not grow with the zoom. */
  const over = useRef<HTMLDivElement>(null);
  /** The part of the page that is drawn: more than is seen, so a movement finds it. */
  const [region, setRegion] = useState<DesignRect | null>(null);
  const camera = useRef<DesignCamera | null>(null);
  /** Nobody moved it since it came to its screen: it then follows what happens to that one. */
  const isResting = useRef(true);
  const fingers = useRef(new Map<number, DesignPoint>());
  const movement = useRef<Movement | null>(null);
  const animation = useRef<number | null>(null);
  const lastPress = useRef<(DesignPoint & { readonly at: number }) | null>(null);

  const place = (next: DesignCamera, isMoving: boolean) => {
    camera.current = next;
    const layer = world.current;
    if (layer === null || view === null) return;
    const snap = (value: number) =>
      Math.round(value * window.devicePixelRatio) / window.devicePixelRatio;
    const x = snap(view.size.width / 2 - next.x * next.zoom);
    const y = snap(view.size.height / 2 - next.y * next.zoom);
    layer.style.transform = `translate(${x}px, ${y}px) scale(${next.zoom})`;
    // A layer of its own moves cheaply and stays blurred when enlarged, so it ends with the movement.
    layer.style.willChange = isMoving ? "transform" : "";
    if (over.current !== null) {
      over.current.style.transform = `translate(${x}px, ${y}px)`;
      over.current.style.setProperty("--design-zoom", String(next.zoom));
    }
    const seen = visibleRect(next, view.size);
    setRegion((known) =>
      known !== null && contains(known, seen)
        ? known
        : grown(seen, seen.width / 2, seen.height / 2),
    );
  };
  const stop = () => {
    if (animation.current !== null) cancelAnimationFrame(animation.current);
    animation.current = null;
  };
  const goTo = (to: DesignCamera) => {
    stop();
    const from = camera.current;
    const isStill = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (from === null || isStill) return place(to, false);
    const began = performance.now();
    const step = (now: number) => {
      const part = Math.min(1, Math.max(0, (now - began) / ANIMATION));
      const eased = 1 - (1 - part) ** 3;
      const between = (one: number, other: number) => one + (other - one) * eased;
      const next = {
        x: between(from.x, to.x),
        y: between(from.y, to.y),
        zoom: from.zoom * (to.zoom / from.zoom) ** eased,
      };
      animation.current = part < 1 ? requestAnimationFrame(step) : null;
      place(part < 1 ? next : to, part < 1);
    };
    animation.current = requestAnimationFrame(step);
  };

  const rest = view === null ? null : atRestNow(view);
  /** What it is at rest on. A screen that is moved or resized takes the view along. */
  const resting = rest === null ? null : `${rest.x} ${rest.y} ${rest.zoom} ${view!.isTrying}`;
  const shown = view === null ? null : `${view.size.width} ${view.size.height}`;
  const follow = useEffectEvent((isNewSize: boolean) => {
    if (rest === null || fingers.current.size > 0) return;
    if (camera.current === null || isNewSize) {
      stop();
      isResting.current = true;
      place(rest, false);
    } else if (isResting.current) goTo(rest);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the camera moves outside React, and comes to rest on what the page has now
  useEffect(() => {
    if (shown !== null) follow(true);
  }, [shown]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the same, for a screen that a bot moves
  useEffect(() => {
    if (resting !== null) follow(false);
  }, [resting]);
  const leave = useEffectEvent(stop);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- an animation may outlast the drawing
  useEffect(() => () => leave(), []);

  /** The middle of the fingers, and how far apart they are. */
  const held = () => {
    const all = [...fingers.current.values()];
    const [one, other] = all;
    const sum = all.reduce((to, { x, y }) => ({ x: to.x + x, y: to.y + y }), { x: 0, y: 0 });
    return {
      x: sum.x / Math.max(1, all.length),
      y: sum.y / Math.max(1, all.length),
      apart:
        one === undefined || other === undefined ? 0 : Math.hypot(one.x - other.x, one.y - other.y),
    };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (view === null || viewport.current === null || fingers.current.size >= 2) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    stop();
    fingers.current.set(event.pointerId, fromMiddle(viewport.current, event));
    const { x, y } = held();
    const at = event.timeStamp;
    const isFirst = fingers.current.size === 1;
    movement.current = {
      from: { x, y },
      since: at,
      hasMoved: !isFirst,
      trail: [{ x, y, at }],
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const moving = movement.current;
    const from = camera.current;
    if (view === null || viewport.current === null || moving === null || from === null) return;
    if (!fingers.current.has(event.pointerId)) return;
    const before = held();
    const next = fromMiddle(viewport.current, event);
    if (!moving.hasMoved && Math.hypot(next.x - moving.from.x, next.y - moving.from.y) < SLIP) {
      return;
    }
    moving.hasMoved = true;
    isResting.current = false;
    fingers.current.set(event.pointerId, next);
    const now = held();
    const { least, most } = zoomLimits(view);
    const wanted = before.apart > 0 && now.apart > 0 ? now.apart / before.apart : 1;
    const zoom = Math.min(most, Math.max(least, from.zoom * wanted));
    // The point of the page between the fingers stays between them.
    const point = pointAt(from, before);
    place(
      zoom === from.zoom
        ? panned(from, now.x - before.x, now.y - before.y)
        : { x: point.x - now.x / zoom, y: point.y - now.y / zoom, zoom },
      true,
    );
    const at = event.timeStamp;
    moving.trail = [...moving.trail.filter((spot) => at - spot.at < LAST), { ...now, at }];
  };

  const settle = (speed: DesignPoint) => {
    if (view === null || camera.current === null) return;
    const to = released(view, camera.current, speed);
    const screen = view.screens.find(({ id }) => id === to.id);
    if (to.id !== view.currentId) onCurrent(to.id);
    if (screen !== undefined) {
      const own = atRest(screen, { ...view, currentId: to.id });
      isResting.current =
        own.zoom === to.camera.zoom && own.x === to.camera.x && own.y === to.camera.y;
    }
    goTo(to.camera);
  };

  const press = (at: DesignPoint, now: number) => {
    const from = camera.current;
    if (view === null || from === null || rest === null) return;
    const last = lastPress.current;
    const isDouble =
      last !== null &&
      now - last.at < DOUBLE.within &&
      Math.hypot(at.x - last.x, at.y - last.y) < DOUBLE.around;
    lastPress.current = isDouble ? null : { ...at, at: now };
    if (!isDouble || view.isTrying) return onPress(pointAt(from, at), from.zoom);
    isResting.current = from.zoom > rest.zoom * 1.05 || from.zoom < rest.zoom * 0.95;
    if (isResting.current) return goTo(rest);
    const zoom = Math.min(zoomLimits(view).most, rest.zoom * 2.5);
    const point = pointAt(from, at);
    goTo({ x: point.x - at.x / zoom, y: point.y - at.y / zoom, zoom });
  };

  const lift = (event: PointerEvent<HTMLDivElement>) => {
    const moving = movement.current;
    if (!fingers.current.delete(event.pointerId) || moving === null) return;
    if (fingers.current.size > 0) {
      // The one that stays goes on from where it is.
      moving.trail = [];
      return;
    }
    movement.current = null;
    if (!moving.hasMoved) {
      const isShort = event.timeStamp - moving.since < LONG_PRESS;
      if (isShort && event.type === "pointerup") press(moving.from, event.timeStamp);
      else settle({ x: 0, y: 0 });
      return;
    }
    const first = moving.trail.find((spot) => event.timeStamp - spot.at < LAST);
    const end = moving.trail.at(-1);
    const time = first === undefined || end === undefined ? 0 : end.at - first.at;
    settle(
      time <= 0 || first === undefined || end === undefined
        ? { x: 0, y: 0 }
        : { x: (end.x - first.x) / time, y: (end.y - first.y) / time },
    );
  };

  /** Goes to a screen that was chosen elsewhere, at rest. */
  const rested = () => {
    isResting.current = true;
    if (rest !== null) goTo(rest);
  };

  return {
    viewport,
    world,
    over,
    region,
    rested,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: lift,
      onPointerCancel: lift,
    },
  };
}
