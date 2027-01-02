// Movement and the few interactive pieces of the home page. The page is complete without this file:
// it only plays scenes once, enables buttons, and never hides text.
const EASE_OUT = "cubic-bezier(.23,1,.32,1)";
const EASE_IN_OUT = "cubic-bezier(.77,0,.175,1)";
const DESKTOP = "(min-width: 1200px)";

interface Step {
  target: Element | null | undefined;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
}

interface Scene {
  root: Element;
  /** Share of `root` on screen before the scene plays. */
  ratio: number;
  steps: Step[];
  playbackRate?: number;
}

const HOP: Keyframe[] = [
  { transform: "translateY(0)" },
  { transform: "translateY(-9px)", offset: 0.4, easing: "cubic-bezier(.5,0,.75,0)" },
  { transform: "translateY(0)" },
];
const hop = (target: Step["target"], delay = 0): Step => ({
  target,
  keyframes: HOP,
  options: { duration: 380, delay, fill: "none" },
});

/** Share of `root` that must be visible. A scene taller than the screen can never show it all. */
export const visibleRatio = (wanted: number, rootHeight: number, viewportHeight: number): number =>
  Math.min(wanted, (0.9 * viewportHeight) / Math.max(1, rootHeight));

/** The lift goes up one floor, waits, then goes down two. `cable` is its length at rest. */
export function liftKeyframes(cable: number): { folder: Keyframe[]; cable: Keyframe[] } {
  const stops = [
    [0, 0],
    [500, 0],
    [1100, -176],
    [1700, -176],
    [2600, 176],
  ] as const;
  const at = (time: number) => ({ offset: time / 2600, easing: EASE_IN_OUT });
  return {
    folder: stops.map(([time, y]) => ({ ...at(time), transform: `translateY(${y}px)` })),
    cable: stops.map(([time, y]) => ({ ...at(time), transform: `scaleY(${(cable + y) / cable})` })),
  };
}

const isShown = (element: Element) => element.getClientRects().length > 0;
const bot = (root: Element | null | undefined, name: string) =>
  root?.querySelector(`.bot[data-bot="${name}"]`);

function buildScenes(home: Element): Scene[] {
  const scenes: Scene[] = [];
  const scene = (root: Element | null, ratio: number, steps: Step[], playbackRate?: number) => {
    if (root) scenes.push({ root, ratio, steps, playbackRate });
  };

  const hero = home.querySelector(".hero");
  const house = [...home.querySelectorAll(".house")].find(isShown);
  const onPhone = house?.classList.contains("on-phone") ?? false;
  const lift = liftKeyframes(onPhone ? 270 : 346);
  const liftOptions = { duration: 2600, easing: "linear" };
  const [first, second, third] = onPhone
    ? ["nour", "felix", "marin"]
    : ["felix", "nour", "colette"];
  scene(hero, 0.05, [
    { target: house?.querySelector(".folder"), keyframes: lift.folder, options: liftOptions },
    { target: house?.querySelector(".lift-cable"), keyframes: lift.cable, options: liftOptions },
    hop(bot(house, first!), 120),
    hop(bot(house, second!), 1180),
    hop(bot(house, third!), 2660),
  ]);

  const rooms = [...home.querySelectorAll(".handoff-rooms > .art")].find(isShown);
  const workers = ["zoe", "felix", "nour"];
  if (onPhone) {
    const steps = home.querySelectorAll(".handoff-steps li");
    workers.forEach((name, index) => scene(steps[index] ?? null, 0.6, [hop(bot(rooms, name), 80)]));
  } else {
    const folders = [...(rooms?.querySelectorAll(".folder") ?? [])];
    scene(
      home.querySelector(".handoff"),
      0.45,
      [
        ...folders.map((target, index) => ({
          target,
          keyframes: [
            { transform: "translateX(-86px)", opacity: 0 },
            { opacity: 1, offset: 0.25 },
            { transform: "none", opacity: 1 },
          ],
          options: { duration: 620, delay: 420 + index * 1200, easing: EASE_IN_OUT },
        })),
        hop(bot(rooms, "zoe"), 200),
        hop(bot(rooms, "felix"), 1400),
        hop(bot(rooms, "nour"), 2500),
        {
          target: rooms?.querySelector(".letter"),
          keyframes: [
            { transform: "translate(-44px, 14px)", opacity: 0 },
            { transform: "none", opacity: 1 },
          ],
          options: { duration: 460, delay: 2960 },
        },
      ],
      1.4,
    );
  }

  const inbox = home.querySelector(".inbox");
  const dive = onPhone ? 190 : 300;
  const diveOptions = {
    duration: 1250,
    delay: 100,
    easing: "cubic-bezier(.5,0,.75,0)",
    fill: "none" as const,
  };
  scene(inbox, 0.6, [
    {
      target: inbox?.querySelector(".inbox-bot"),
      keyframes: [
        { transform: "none" },
        { transform: `translateY(${dive}px)`, offset: 0.4, easing: EASE_OUT },
        { transform: `translateY(${dive}px)`, offset: 0.45, easing: EASE_OUT },
        { transform: "none" },
      ],
      options: diveOptions,
    },
    {
      target: inbox?.querySelector(".inbox-letter"),
      keyframes: [
        { transform: "none", opacity: 1 },
        { transform: "translateY(24px) rotate(5deg)", opacity: 0, offset: 0.2 },
        { transform: "translateY(24px) rotate(5deg)", opacity: 0, offset: 0.62, easing: EASE_OUT },
        { transform: "none", opacity: 1 },
      ],
      options: diveOptions,
    },
  ]);

  const clock = home.querySelector(".automations");
  const hand = (selector: string, from: number, to: number): Step => ({
    target: clock?.querySelector(selector),
    keyframes: [{ transform: `rotate(${from}deg)` }, { transform: `rotate(${to}deg)` }],
    options: { duration: 1100, delay: 150, easing: EASE_IN_OUT },
  });
  scene(clock, 0.6, [
    hand(".minute-hand", 150, 360),
    hand(".hour-hand", 222, 240),
    hop(bot(clock, "paul"), 1260),
  ]);

  const computer = home.querySelector(".computer");
  scene(computer, 0.9, [
    {
      target: computer?.querySelector(".dark-windows path"),
      keyframes: [{ fill: "#ffe38f" }, { fill: "#39437a" }],
      options: { duration: 260, delay: 700 },
    },
    hop(bot(home.querySelector(".night-server"), "paul"), 1100),
  ]);
  scene(home.querySelector(".phone-card"), 0.6, [
    {
      target: home.querySelector(".phone-body"),
      keyframes: [0, -2.5, 2.5, -2, 2, -1, 0].map((angle) => ({
        transform: `rotate(${angle}deg)`,
      })),
      options: { duration: 420, delay: 500, easing: "linear", fill: "none" },
    },
  ]);
  return scenes;
}

/** Plays each scene once, one at a time, and finishes the ones the visitor scrolled past. */
function playScenes(scenes: Scene[]) {
  const ready = new Map<Element, { scene: Scene; animations: Animation[] }>();
  const waiting: Element[] = [];
  let playing: Element | null = null;

  const isOnScreen = (root: Element, margin: number) => {
    const box = root.getBoundingClientRect();
    return box.bottom > margin && box.top < innerHeight - margin;
  };
  const finish = (root: Element) => {
    for (const animation of ready.get(root)?.animations ?? []) animation.cancel();
    ready.delete(root);
  };
  const next = () => {
    if (playing && waiting.length > 0 && !isOnScreen(playing, 120)) {
      const left = playing;
      playing = null;
      finish(left);
    }
    if (playing) return;
    const root = waiting.shift();
    if (!root) return;
    const entry = ready.get(root);
    if (!entry || !isOnScreen(root, 80)) {
      finish(root);
      next();
      return;
    }
    playing = root;
    for (const animation of entry.animations) {
      animation.playbackRate = entry.scene.playbackRate ?? 1;
      animation.play();
    }
    void Promise.allSettled(entry.animations.map((animation) => animation.finished)).then(() => {
      if (playing !== root) return;
      playing = null;
      if (root.matches(".hero")) ready.delete(root);
      else finish(root);
      next();
    });
  };

  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting, intersectionRatio, boundingClientRect } of entries) {
        const entry = ready.get(target);
        if (!entry || !isIntersecting) continue;
        const ratio = visibleRatio(entry.scene.ratio, boundingClientRect.height, innerHeight);
        if (intersectionRatio < ratio - 0.01) continue;
        observer.unobserve(target);
        waiting.push(target);
        next();
      }
    },
    { threshold: [0, 0.05, 0.2, 0.35, 0.45, 0.6, 0.9, 1] },
  );
  for (const scene of scenes) {
    const animations = scene.steps.flatMap(({ target, keyframes, options }) => {
      if (!target) return [];
      const animation = target.animate(keyframes, { fill: "both", easing: EASE_OUT, ...options });
      animation.pause();
      return [animation];
    });
    ready.set(scene.root, { scene, animations });
    observer.observe(scene.root);
  }

  return {
    isPlaying: () => playing !== null,
    stop() {
      observer.disconnect();
      waiting.length = 0;
      playing = null;
      for (const root of ready.keys()) finish(root);
    },
  };
}

export function startHome(): void {
  const home = document.querySelector<HTMLElement>(".home");
  if (!home) return;
  const stillness = matchMedia("(prefers-reduced-motion: reduce)");
  const scenes = stillness.matches ? null : playScenes(buildScenes(home));
  stillness.addEventListener("change", () => {
    if (stillness.matches) scenes?.stop();
  });

  const play = ({ target, keyframes, options }: Step) => {
    if (target && !stillness.matches) target.animate(keyframes, { easing: EASE_OUT, ...options });
  };

  blink(home, () => !stillness.matches && !document.hidden && !scenes?.isPlaying());
  for (const system of home.querySelectorAll(".system")) {
    system.addEventListener("pointerenter", () => {
      if (!scenes?.isPlaying()) play(hop(system.querySelector(".bot")));
    });
  }
  enableInbox(home, play, stillness);
  enableCopy(home);
  enableQuestions(home, play);
  enableBell(home, play);
}

type Play = (step: Step) => void;

/** Blinks one visible character at a time. The timer stops when none is on screen. */
function blink(home: HTMLElement, allowed: () => boolean) {
  const visible = new Set<Element>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) visible.add(target);
      else visible.delete(target);
    }
    if (visible.size === 0) {
      clearInterval(timer);
      timer = undefined;
      return;
    }
    timer ??= setInterval(() => {
      if (!allowed()) return;
      const chosen = [...visible][Math.floor(Math.random() * visible.size)];
      chosen?.animate({ "--eye": ["1", "0.08", "1"] }, 170);
    }, 700);
  });
  for (const character of home.querySelectorAll(".bot")) observer.observe(character);
}

interface Decision {
  question: string;
  context: string;
  answers: Array<{ label: string; effect: string }>;
}

function enableInbox(home: HTMLElement, play: Play, stillness: MediaQueryList) {
  const scene = home.querySelector<HTMLElement>(".inbox-scene")!;
  const view = scene.querySelector<HTMLElement>(".window")!;
  const following: Decision = JSON.parse(view.dataset.next!);
  const buttons = [...view.querySelectorAll<HTMLButtonElement>(".answers button")];
  const letter = scene.querySelector<SVGElement>(".inbox-letter")!;
  const write = (selector: string, text: string) => {
    view.querySelector(selector)!.textContent = text;
  };
  let answered = false;

  const showNext = () => {
    write("[data-count]", "2");
    write("[data-from]", "Marin");
    view.querySelector("[data-face] use")!.setAttribute("href", "#bot-marin");
    write("[data-question]", following.question);
    write("[data-context]", following.context);
    for (const [index, button] of buttons.entries()) {
      const answer = following.answers[index]!;
      button.querySelector("b")!.textContent = answer.label;
      button.querySelector("span")!.textContent = answer.effect;
    }
    const lines = view.querySelectorAll(
      ".decision-from, [data-question], [data-context], .answers",
    );
    for (const [index, target] of [...lines].entries()) {
      play({
        target,
        keyframes: [
          { opacity: 0, transform: "translateY(8px)" },
          { opacity: 1, transform: "none" },
        ],
        options: { duration: 200, delay: index * 25, fill: "backwards" },
      });
    }
  };

  const leave = () => {
    if (stillness.matches) {
      letter.style.visibility = "hidden";
      return;
    }
    const scale = scene.clientWidth < 560 ? 0.35 : 1;
    const dive = scene.clientWidth < 560 ? 190 : 300;
    play({
      target: letter,
      keyframes: [
        { transform: "none", opacity: 1 },
        {
          transform: `translate(${60 * scale}px, ${-150 * scale}px) rotate(15deg)`,
          opacity: 1,
          offset: 0.45,
        },
        {
          transform: `translate(${820 * scale}px, ${-420 * scale}px) rotate(27deg)`,
          opacity: 0,
        },
      ],
      options: { duration: 800, easing: EASE_IN_OUT, fill: "forwards" },
    });
    play({
      target: scene.querySelector(".inbox-bot"),
      keyframes: [
        { transform: "none" },
        { transform: "translateY(-26px)", offset: 0.22 },
        { transform: "none", offset: 0.45 },
        { transform: "none", offset: 0.6 },
        { transform: `translateY(${dive}px)` },
      ],
      options: { duration: 1500, easing: "ease-in-out", fill: "forwards" },
    });
  };

  for (const button of buttons) {
    button.disabled = false;
    button.addEventListener("click", () => {
      if (answered) return;
      answered = true;
      // `disabled` would drop the keyboard focus in the middle of the page.
      for (const other of buttons) other.setAttribute("aria-disabled", "true");
      button.querySelector("b")!.textContent = button.dataset.done!;
      leave();
      setTimeout(showNext, stillness.matches ? 0 : 420);
    });
  }
}

function enableCopy(home: HTMLElement) {
  const button = home.querySelector<HTMLButtonElement>("[data-copy]")!;
  const status = home.querySelector("[data-copy-status]")!;
  const label = button.textContent;
  let timer: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy!);
    } catch {
      return;
    }
    // The button keeps its width, so the command next to it does not move.
    button.style.minWidth = `${button.offsetWidth}px`;
    button.textContent = button.dataset.copied!;
    status.textContent = button.dataset.copied!;
    clearTimeout(timer);
    timer = setTimeout(() => {
      button.textContent = label;
      status.textContent = "";
    }, 1600);
  });
}

function enableQuestions(home: HTMLElement, play: Play) {
  const desktop = matchMedia(DESKTOP);
  const marin = home.querySelector(".faq-typewriter .bot");
  for (const details of home.querySelectorAll<HTMLDetailsElement>(".faq details")) {
    const answer = details.querySelector<HTMLElement>(".answer")!;
    details.querySelector("summary")!.addEventListener("click", (event) => {
      if (details.open) {
        // The typewriter always holds a sheet.
        if (desktop.matches) event.preventDefault();
        return;
      }
      requestAnimationFrame(() => {
        if (desktop.matches) {
          play({
            target: answer,
            keyframes: [
              { transform: "translateY(60%)", clipPath: "inset(0 0 60% 0)" },
              { transform: "none", clipPath: "inset(0)" },
            ],
            options: { duration: 420 },
          });
          play(hop(marin, 260));
        } else {
          play({
            target: answer,
            keyframes: [
              { height: "0px", opacity: 0 },
              { height: `${answer.offsetHeight}px`, opacity: 1 },
            ],
            options: { duration: 260 },
          });
        }
      });
    });
  }
}

function enableBell(home: HTMLElement, play: Play) {
  const doorstep = home.querySelector<HTMLElement>(".doorstep")!;
  const bell = doorstep.querySelector<HTMLButtonElement>(".bell")!;
  const title = doorstep.querySelector<HTMLElement>("h2")!;
  const invitation = title.textContent;
  bell.disabled = false;
  bell.addEventListener("click", () => {
    const open = doorstep.classList.toggle("door-open");
    bell.setAttribute("aria-pressed", String(open));
    title.textContent = open ? title.dataset.hello! : invitation;
    if (!open) return;

    play({
      target: bell.firstElementChild,
      keyframes: [
        { transform: "scale(1)" },
        { transform: "scale(.86)", offset: 0.35 },
        { transform: "scale(1)" },
      ],
      options: { duration: 180 },
    });
    play({
      target: bell,
      keyframes: [0, -4, 4, -3, 3, 0].map((angle) => ({ transform: `rotate(${angle}deg)` })),
      options: { duration: 320, delay: 60, easing: "linear" },
    });
    const door = [...doorstep.querySelectorAll(".door")].find(isShown);
    if (!door) return;
    const fanlight = door.querySelector(".fanlight")!;
    for (const [index, target] of [...fanlight.querySelectorAll(".bot")].entries()) {
      play({
        target,
        keyframes: [
          { opacity: 1, transform: "none" },
          { opacity: 1, transform: "translateY(70px)" },
        ],
        options: { duration: 220, delay: 200 + index * 40, easing: EASE_IN_OUT, fill: "backwards" },
      });
    }
    for (const target of door.querySelectorAll(".door-leaf, .door-panels, .door-knob")) {
      play({
        target,
        keyframes: [
          { transform: "scaleX(1)", opacity: 1 },
          { transform: "scaleX(.2)", opacity: target.matches(".door-knob") ? 0 : 1 },
        ],
        options: { duration: 380, delay: 420, easing: EASE_IN_OUT, fill: "backwards" },
      });
    }
    play({
      target: door.querySelector(".light-on-the-step"),
      keyframes: [{ opacity: 0 }, { opacity: 1 }],
      options: { duration: 300, delay: 560, fill: "backwards" },
    });
    for (const [index, target] of [...door.querySelectorAll(".ins .bot")].entries()) {
      play({
        target,
        keyframes: [
          { opacity: 0, transform: "translateY(12px)" },
          { opacity: 1, transform: "none" },
        ],
        options: { duration: 240, delay: 620 + index * 60, fill: "backwards" },
      });
    }
    const doorway = fanlight.getBoundingClientRect().left + 86;
    for (const [index, target] of [...door.querySelectorAll(".away .bot")].entries()) {
      const distance = doorway - target.getBoundingClientRect().left;
      const keyframes = Array.from({ length: 13 }, (_, frame) => {
        const progress = frame / 12;
        const bounce = Math.abs(Math.sin(progress * Math.PI * 3)) * 14 * (1 - progress * 0.4);
        return {
          transform: `translate(${distance * (1 - progress)}px, ${-bounce}px)`,
          opacity: frame ? 1 : 0,
        };
      });
      play({
        target,
        keyframes,
        options: {
          duration: 760,
          delay: 760 + index * 110,
          easing: "cubic-bezier(.3,.6,.4,1)",
          fill: "backwards",
        },
      });
    }
    play(hop(bot(door, "colette"), 640));
  });
}
