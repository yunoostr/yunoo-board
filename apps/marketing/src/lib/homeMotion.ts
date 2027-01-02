// Movement and the few interactive pieces of the home page. The page is complete without this file:
// it only plays scenes once, enables buttons, and never hides what is on screen.
import {
  EASE_IN_OUT,
  EASE_OUT,
  type Step,
  bot,
  buildScenes,
  hop,
  isShown,
  playScenes,
} from "./sectionScenes";
import type { Hosts } from "./journey/journey";

const DESKTOP = "(min-width: 1200px)";

export function startHome(): void {
  const home = document.querySelector<HTMLElement>(".home");
  if (!home) return;
  const stillness = matchMedia("(prefers-reduced-motion: reduce)");
  const travels = CSS.supports("animation-timeline: view()") && "ScrollTimeline" in window;
  const scenes = stillness.matches ? null : playScenes(buildScenes(home, travels));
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
  const hero = home.querySelector<HTMLElement>(".hero")!;
  const inbox = enableInbox(home, play, stillness);
  void import("./house/house").then(async ({ startHouse }) => {
    const house = startHouse(hero);
    if (!travels) return;
    const { startJourney } = await import("./journey/journey");
    startJourney(home, { house, inbox });
  });
  enableCopy(home);
  enableQuestions(home, play);
  enableBell(home, play);
}

type Play = (step: Step) => void;

/** Blinks one visible character at a time, outside the house, whose inhabitants have their own
 *  life. The timer stops when none is on screen. */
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
      // In a margin Colette is often the only one: she would never stop blinking.
      if (chosen?.closest(".traveller") && Math.random() < 0.7) return;
      chosen?.animate({ "--eye": ["1", "0.08", "1"] }, 170);
    }, 700);
  });
  for (const character of home.querySelectorAll(".bot:not(.house .bot)"))
    observer.observe(character);
}

interface Decision {
  question: string;
  context: string;
  answers: Array<{ label: string; effect: string }>;
}

function enableInbox(home: HTMLElement, play: Play, stillness: MediaQueryList): Hosts["inbox"] {
  const scene = home.querySelector<HTMLElement>(".inbox-scene")!;
  const view = scene.querySelector<HTMLElement>(".window")!;
  const following: Decision = JSON.parse(view.dataset.next!);
  const buttons = [...view.querySelectorAll<HTMLButtonElement>(".answers button")];
  const letter = scene.querySelector<SVGElement>(".inbox-letter")!;
  const write = (selector: string, text: string) => {
    view.querySelector(selector)!.textContent = text;
  };
  const colette = scene.querySelector(".inbox-bot")!;
  let answered = false;
  let dive: Animation | undefined;
  let onGone = () => {};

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
    const depth = scene.clientWidth < 560 ? 190 : 300;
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
    // She is elsewhere on the page: nobody dives here.
    const where = home.dataset.colette;
    if (where && where !== "inbox") return;
    dive = colette.animate(
      [
        { transform: "none" },
        { transform: "translateY(-26px)", offset: 0.22 },
        { transform: "none", offset: 0.45 },
        { transform: "none", offset: 0.6 },
        { transform: `translateY(${depth}px)` },
      ],
      { duration: 1500, easing: "ease-in-out", fill: "forwards" },
    );
    onGone();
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
  return {
    isGone: () => dive !== undefined,
    whenGone: (listener) => (onGone = listener),
    callBack() {
      dive?.cancel();
      dive = undefined;
    },
  };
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
    const landed = doorstep.querySelector(".landed");
    play(hop(bot(landed && isShown(landed) ? landed : door, "colette"), 640));
  });
}
