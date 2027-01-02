// Colette leaves the house when the page scrolls, and visits the places further down where the page
// already draws her. The scroll position leads her, both ways. Everything is measured once, then
// left to the browser. Without this file she is simply in each of her places.
import { WIDE_JOURNEY, isShown } from "../sectionScenes";
import {
  type Land,
  type Place,
  type Pose,
  type Route,
  type Spot,
  changes,
  narrowRoute,
  placeAt,
  poseAt,
  samples,
  wideRoute,
} from "./route";

const EASE_OUT = "cubic-bezier(.23,1,.32,1)";
/** Leaves gently and lands gently. */
const EASE_BOTH = "cubic-bezier(.4,0,.2,1)";
/** Side of the square she is drawn in, as in `journey.css`. */
const DRAWN = 160;
/** Height of a hop, as a share of her size. */
const HOP = 0.09;

/** What the journey asks of the places she comes from. */
export interface Hosts {
  house: {
    /** She goes out. Resolves once the gesture she was in the middle of is over. */
    seeOut: () => Promise<void>;
    /** She is back. */
    welcome: () => void;
  };
  inbox: {
    /** After an answer she has left with the letter: she comes back. Says if she was gone. */
    callBack: () => boolean;
  };
}

/** Top left corner on the page, whatever moves the element at the moment. */
function corner(element: HTMLElement): { x: number; y: number } {
  let [x, y] = [0, 0];
  for (let node: Element | null = element; node instanceof HTMLElement; node = node.offsetParent) {
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y };
}

/** Her square in a drawing, which is not the box around her lines. */
function drawnSpot(use: SVGUseElement): Spot {
  const { a: scale, e: left, f: top } = use.getScreenCTM()!;
  const size = use.width.baseVal.value * scale;
  return { x: left + scrollX + size / 2, y: top + scrollY + size / 2, size };
}

const layoutSpot = (element: HTMLElement): Spot => {
  const { x, y } = corner(element);
  const size = element.offsetWidth;
  return { x: x + size / 2, y: y + size / 2, size };
};

export function startJourney(home: HTMLElement, hosts: Hosts): void {
  const find = <T extends Element = HTMLElement>(selector: string) =>
    home.querySelector<T>(selector)!;
  const shown = (selector: string) => [...home.querySelectorAll(selector)].find(isShown)!;
  const traveller = find(".traveller");
  const path = find(".traveller-path");
  const hop = find(".traveller-hop");
  const sway = find(".traveller-sway");
  const umbrella = find<SVGElement>(".traveller .umbrella");
  const letter = find<SVGElement>(".traveller .letter");
  const inboxBot = find(".inbox-bot");
  const inboxLetter = find<SVGElement>(".inbox-letter");
  const evening = find(".evening");
  const dusk = find(".dusk");
  const wide = matchMedia(WIDE_JOURNEY);
  const stillness = matchMedia("(prefers-reduced-motion: reduce)");

  const timeline = new ScrollTimeline({ source: document.documentElement, axis: "block" });

  let route: Route | undefined;
  /** The scroll position the route was last followed to. */
  let position = scrollY;
  let readPosition = () => scrollY;
  let animations: Animation[] = [];
  let place: Place | "away" | undefined;
  /** She ends her gesture in the house before she goes. */
  let isLeaving = false;
  /** Brings her from where she was seen to where the scroll position wants her. */
  let catchUp: Animation | undefined;
  let swaying: Animation | undefined;

  /** Not `layoutSpot`: her room is measured in fractions of a pixel. */
  function roomSpot(): Spot {
    const { left, top, width } = find('[data-room="colette"] .resident').getBoundingClientRect();
    return { x: left + scrollX + width / 2, y: top + scrollY + width / 2, size: width };
  }

  function measure(): Land {
    const bottom = (element: HTMLElement) => corner(element).y + element.offsetHeight;
    const height = wide.matches ? innerHeight : document.documentElement.clientHeight;
    const width = document.documentElement.clientWidth;
    const inbox = find(".inbox");
    const night = getComputedStyle(find(".night"));
    const { position, marginBottom } = getComputedStyle(dusk);
    return {
      width,
      height,
      end: document.documentElement.scrollHeight - height,
      margin: corner(find(".section-first .grid")).x,
      heroBottom: bottom(find(".hero")),
      houseLeft: corner(find(".house")).x,
      firstCardTop: corner(find(".handoff")).y,
      room: roomSpot(),
      inbox: {
        top: corner(inbox).y,
        bottom: bottom(inbox),
        textBottom: bottom(find(".inbox .card-text")),
        windowTop: corner(find(".inbox .window")).y,
        bot: layoutSpot(inboxBot),
      },
      evening: {
        top: corner(evening).y,
        bottom: bottom(evening),
        street: Number.parseFloat(night.top) - 14,
        villageGone:
          position === "sticky"
            ? bottom(evening) - Number.parseFloat(marginBottom)
            : corner(evening).y + dusk.offsetHeight,
      },
      downloadsTop: corner(find("#downloads .big")).y,
      door: drawnSpot(shown(".door").querySelector(':scope > g > [data-bot="colette"] > use')!),
    };
  }

  /** Where the scroll position puts her, in the coordinates of `.traveller`. */
  function poseNow(at = position): Pose {
    const pose = poseAt(route!.waypoints, at);
    return wide.matches ? { ...pose, y: pose.y - at } : pose;
  }

  /** The browser moves `target` between two scroll positions. */
  function follow(
    target: Element,
    keyframes: Keyframe[],
    [from, to]: readonly [number, number],
    fill: FillMode = "both",
    iterations = 1,
  ): Animation {
    const animation = target.animate(keyframes, {
      timeline,
      rangeStart: `${from}px`,
      rangeEnd: `${to}px`,
      fill,
      iterations,
      easing: "linear",
    });
    animations.push(animation);
    return animation;
  }

  function mount() {
    if (stillness.matches) return;
    place = undefined;
    try {
      layRoute();
    } catch (error) {
      // No journey is better than no Colette: the page draws her in each of her places.
      console.error(error);
      unmount();
      hosts.house.welcome();
      return;
    }
    position = scrollY;
    update();
  }

  function layRoute() {
    const land = measure();
    route = wide.matches ? wideRoute(land) : narrowRoute(land);
    home.dataset.journey = wide.matches ? "wide" : "narrow";
    const { waypoints } = route;
    const first = wide.matches ? 0 : waypoints[0]!.at;
    // Once at the door, on a wide screen, she moves up with the page.
    const last = wide.matches
      ? Math.max(land.end, waypoints.at(-1)!.at) + 200
      : waypoints.at(-1)!.at;
    const keyframes = (keys: ReadonlyArray<keyof Pose>, draw: (pose: Pose) => string) =>
      [...new Set([first, ...samples(waypoints, keys), last])].map((at) => ({
        offset: (at - first) / (last - first),
        transform: draw(poseNow(at)),
      }));
    const walk = follow(
      path,
      keyframes(
        ["x", "y", "size", "tilt"],
        ({ x, y, size, tilt }) =>
          `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) rotate(${tilt.toFixed(2)}deg) scale(${(size / DRAWN).toFixed(4)})`,
      ),
      [first, last],
    );
    // `scrollY` would make the browser compute the whole page twice per frame. The animation knows.
    readPosition = () => {
      const progress = walk.effect?.getComputedTiming().progress;
      return typeof progress === "number" ? first + (last - first) * progress : scrollY;
    };
    for (const [target, key] of [
      [umbrella, "umbrella"],
      [letter, "letter"],
    ] as const) {
      const scale = (at: number) => `scale(${Math.max(0.001, poseNow(at)[key]).toFixed(3)})`;
      // Only where it opens or closes. Each change holds until the next one.
      for (const [index, range] of changes(waypoints, key).entries()) {
        const [from, to] = [range[0]!, range.at(-1)!];
        const frames = range.map((at) => ({
          offset: (at - from) / (to - from),
          transform: scale(at),
        }));
        follow(target, frames, [from, to], index === 0 ? "both" : "forwards");
      }
    }
    for (const { from, to, hops } of route.walks) {
      const ground = { transform: "none", easing: "ease-out" };
      const top = { transform: `translateY(${-HOP * 100}%)`, easing: "ease-in" };
      follow(hop, [ground, top, ground], [from, to], "none", hops);
    }
    if (route.growth) grow(route.growth, land);
  }

  /** In the inbox, the drawing of the page grows behind the window, and the letter with it. */
  function grow({ from, to, start }: NonNullable<Route["growth"]>, { inbox: { bot } }: Land) {
    const rest = { translate: "0px 0px", scale: "1" };
    const small = {
      translate: `${start.x - bot.x}px ${start.y - bot.y}px`,
      scale: String(start.size / bot.size),
    };
    // Once there she is the plain drawing of the page again, which costs nothing.
    follow(inboxBot, [small, rest], [from, to], "backwards");
    const inHand = { translate: `${bot.size * 0.21}px ${bot.size * 0.06}px`, scale: "0.001" };
    follow(inboxLetter, [inHand, { ...inHand, offset: 0.3 }, rest], [from, to], "backwards");
  }

  function unmount() {
    for (const animation of animations) animation.cancel();
    animations = [];
    catchUp?.cancel();
    catchUp = undefined;
    swaying?.cancel();
    swaying = undefined;
    delete home.dataset.colette;
    delete home.dataset.journey;
    route = undefined;
  }

  /** Starts from `seen`, and joins the route in a moment. */
  function join(seen: Pose) {
    const pose = poseNow();
    const [x, y] = [seen.x - pose.x, seen.y - pose.y];
    const distance = Math.hypot(x, y);
    if (distance < 1 && Math.abs(seen.size - pose.size) < 1) return;
    catchUp?.cancel();
    traveller.style.transformOrigin = `${pose.x}px ${pose.y}px`;
    const animation = traveller.animate(
      { transform: [`translate(${x}px,${y}px) scale(${seen.size / pose.size})`, "none"] },
      { duration: Math.min(600, 260 + distance * 0.5), easing: EASE_BOTH },
    );
    catchUp = animation;
    animation.finished.then(
      () => {
        if (catchUp !== animation) return;
        catchUp = undefined;
        update();
      },
      () => {},
    );
  }

  /** She swings a little under her umbrella, page still or not. */
  function swing(isFlying: boolean) {
    if (isFlying === (swaying !== undefined)) return;
    if (isFlying) {
      const middle = { transform: "none", easing: "ease-out" };
      const side = (way: 1 | -1) => ({
        transform: `translateY(${2.5 * way}px) rotate(${1.5 * way}deg)`,
        easing: "ease-in",
      });
      swaying = sway.animate([middle, side(1), middle, side(-1), middle], {
        duration: 5200,
        iterations: Infinity,
      });
      return;
    }
    const { transform } = getComputedStyle(sway);
    swaying?.cancel();
    swaying = undefined;
    sway.animate({ transform: [transform, "none"] }, { duration: 180, easing: EASE_OUT });
  }

  function update() {
    if (!route) return;
    const next = placeAt(route, position);
    swing(next === "away" && poseNow().umbrella > 0.95);
    if (next === place || isLeaving) return;
    // She is still on her way to the spot, where the page would draw her at once.
    if (catchUp && (next === "house" || next === "door")) return;
    const before = place;
    if (before === "house") return void leaveHouse();
    const wasGone = moveTo(next);
    if (next === "house") hosts.house.welcome();
    else if (before === undefined) void hosts.house.seeOut();
    if (before === "inbox" && next === "away" && wasGone) join({ ...poseNow(), size: 1 });
  }

  /** An answer given before she got there, or while she was there, must not keep her hidden in the
   *  inbox. Says if it did. */
  function moveTo(next: Place | "away"): boolean {
    const isMove = place !== undefined && place !== next;
    place = next;
    home.dataset.colette = next;
    return isMove && hosts.inbox.callBack();
  }

  async function leaveHouse() {
    isLeaving = true;
    await hosts.house.seeOut();
    isLeaving = false;
    if (!route) return;
    const next = placeAt(route, position);
    moveTo(next);
    if (next === "house") {
      hosts.house.welcome();
      return;
    }
    const { x, y, size } = route.waypoints[0]!;
    swing(next === "away" && poseNow().umbrella > 0.95);
    if (next === "away") join({ ...poseNow(), x, y: wide.matches ? y - position : y, size });
  }

  // A question opens, the phone turns, the window changes size. Not the address bar of a phone.
  const shape = () =>
    [document.documentElement.clientWidth, wide.matches && innerHeight, home.offsetHeight].join();
  let measured = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const remount = () => {
    const seen = route && place === "away" ? poseNow() : undefined;
    const [before, journey] = [place, home.dataset.journey];
    unmount();
    measured = shape();
    mount();
    if (place !== before) hosts.inbox.callBack();
    if (seen && place === before && home.dataset.journey === journey) join(seen);
  };
  const check = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (shape() !== measured) remount();
    }, 120);
  };

  measured = shape();
  mount();
  new ResizeObserver(check).observe(home);
  addEventListener("resize", check);
  let isQueued = false;
  const onFrame = () => {
    isQueued = false;
    position = readPosition();
    update();
  };
  addEventListener(
    "scroll",
    () => {
      if (isQueued) return;
      isQueued = true;
      requestAnimationFrame(onFrame);
    },
    { passive: true },
  );
  addEventListener("beforeprint", unmount);
  addEventListener("afterprint", remount);
  stillness.addEventListener("change", () => {
    remount();
    if (stillness.matches) hosts.house.welcome();
  });
}
