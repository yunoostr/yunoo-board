// The house at the top of the home page. Without this file it is complete and still.
import {
  Actor,
  EASE_OUT,
  FALL,
  between,
  ignoreInterruption,
  pick,
  pose,
  setPaused,
} from "./engine";
import { Chimney } from "./chimney";
import { type Household, Turns } from "./household";
import { Lift } from "./lift";
import {
  DRAWINGS,
  Resident,
  type ResidentName,
  dance,
  findTheLamp,
  sleep,
  wakeUp,
} from "./resident";
import { type Act, LIVES } from "./residents";
import type { Hosts } from "../journey/journey";

const CONFETTI = ["#ffcf4d", "#e05a9c", "#38a8f5", "#1f9d6b", "#f08a3c", "#8b5cf6", "#fff"];

/** Time to end a gesture before going out, in milliseconds. */
const SETTLE = 220;

export function startHouse(hero: HTMLElement): Hosts["house"] {
  const find = <T extends Element>(selector: string) => hero.querySelector<T>(selector)!;
  const root = find<HTMLElement>(".house");
  const inside = find<HTMLElement>(".house-inside");
  const moon = find<HTMLButtonElement>(".moon");
  const phone = matchMedia("(max-width: 599.98px)");
  const stillness = matchMedia("(prefers-reduced-motion: reduce)");

  const residents = new Map<ResidentName, Resident>();
  for (const room of root.querySelectorAll<HTMLElement>("[data-room]")) {
    const name = room.dataset.room as ResidentName;
    residents.set(name, new Resident(name, room));
  }
  const turns = new Turns();
  /** What concerns the whole house: night and party. */
  const ambience = new Actor(inside, [...root.querySelectorAll<HTMLElement>(".confetti .effect")]);
  const blinks = new Actor(root);
  const hint = new Actor(root);
  const lastAct = new Map<ResidentName, Act>();
  const lastReaction = new Map<ResidentName, Act>();
  /** Once the visitor has clicked anything, they need no hint. */
  let hasPlayed = false;
  let moonClickedAt = -Infinity;

  const withRoom = () => [...residents.values()].filter(({ root: room }) => room.offsetWidth > 0);
  const present = () => withRoom().filter(({ away }) => !away);
  const light = (a: Resident, isOn: boolean) => a.root.classList.toggle("unlit", !isOn);
  const fallAsleep = (a: Resident) => {
    a.asleep = true;
    a.acts = 0;
    light(a, false);
    a.root.classList.add("asleep");
  };
  const getUp = (a: Resident) => {
    a.asleep = false;
    a.acts = 0;
    light(a, true);
    a.root.classList.remove("asleep");
  };
  /** An empty room has its lamp off at night. */
  const leaveRoom = (a: Resident) => light(a, !house.night);
  const backToLife = (a: Resident) =>
    void a.play(
      async () => {},
      () => void live(a),
    );

  /** Everyday life: one act at a time, in turn with the others. */
  async function live(a: Resident, firstWait = between(1400, 4200)): Promise<void> {
    if (stillness.matches || house.party) return;
    const turn = ++a.turn;
    const stayQuiet = async (duration: number) => {
      await a.wait(duration);
      a.assertTurn(turn);
    };
    try {
      if (a.asleep) return await sleep(a);
      await stayQuiet(firstWait);
      for (;;) {
        // At night, whoever has nothing left to do goes back to sleep.
        if (house.night && !a.nightOwl && ++a.acts > 2) {
          fallAsleep(a);
          void live(a);
          return;
        }
        await turns.take(a);
        // The first act of each is the one where the hand shows best.
        const { work } = LIVES[a.name];
        const act = lastAct.has(a.name) ? pick(work, lastAct.get(a.name))! : work[0]!;
        lastAct.set(a.name, act);
        await act(a);
        a.assertTurn(turn);
        await a.rest(260);
        turns.release(a);
        await stayQuiet(between(1600, 5200));
      }
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      ignoreInterruption(error);
    } finally {
      if (turn === a.turn) turns.release(a);
    }
  }

  const house: Household = {
    inside,
    residents,
    turns,
    isPhone: () => phone.matches,
    isStill: () => stillness.matches,
    night: false,
    party: false,
    live,
  };
  const lift = new Lift(house);
  const chimney = new Chimney(find(".chimney"), house);

  /* Clicks on the inhabitants */

  function react(a: Resident, act: () => Promise<void>) {
    turns.release(a);
    a.root.classList.add("clicked");
    void a.play(act, () => {
      a.reactingSince = 0;
      a.root.classList.remove("clicked");
      void live(a);
    });
  }

  function touch(a: Resident) {
    hasPlayed = true;
    if (stillness.matches) {
      // No large movement: a blink, and the lamp.
      if (a.asleep) {
        getUp(a);
        a.bot.style.setProperty("--eye", "1");
      }
      a.blink(220);
      return;
    }
    // Every click is felt at once, even during a reaction.
    a.bounce([pose(0, 0, 0, 1.1, 0.88), pose(0, 0, 0, 0.97, 1.04), pose()], 260);
    if (house.party || performance.now() - a.reactingSince < 450) return;
    a.reactingSince = performance.now();
    a.greeted = true;
    if (a.asleep) {
      getUp(a);
      react(a, () => wakeUp(a));
      if (present().every(({ asleep }) => !asleep)) void ambience.play(celebrate);
      return;
    }
    light(a, true);
    a.acts = 0;
    const act = pick(LIVES[a.name].react, lastReaction.get(a.name))!;
    lastReaction.set(a.name, act);
    react(a, () => act(a));
    // The first surprise: everyone has been greeted.
    if (!house.night && present().every(({ greeted }) => greeted)) {
      void ambience.play(async () => {
        await ambience.wait(2600);
        await celebrate();
      });
    }
  }

  function pullLamp(a: Resident) {
    hasPlayed = true;
    if (!stillness.matches) {
      const swing = [14, -11, 8, -5, 2, 0].map((angle) => ({
        transform: `rotate(${angle}deg)`,
        easing: "ease-in-out",
      }));
      a.parts.lamp?.animate(swing, 1100);
    }
    // A second click in the dark only swings the lamp, so it cannot flash.
    if (house.party || performance.now() - a.lampUsedAt < 700) return;
    a.lampUsedAt = performance.now();
    if (a.asleep && !a.away) {
      touch(a);
      return;
    }
    const wasOff = a.root.classList.contains("unlit");
    light(a, wasOff);
    if (!wasOff && !stillness.matches && !a.away)
      react(a, () => findTheLamp(a, () => light(a, true)));
  }

  /* The moon */

  /** The night pictures are those of the sunset further down. They only load here. */
  async function loadNight() {
    for (const layer of hero.querySelectorAll<HTMLElement>(
      ".hero-far, .hero-near, .hero-near-right",
    )) {
      if (layer.offsetWidth === 0 || layer.querySelector(".at-night")) continue;
      const scene = layer.classList.contains("hero-far") ? ".dusk-far" : ".dusk-near";
      const day = layer.querySelector("img")!;
      const night = document.createElement("span");
      night.className = "at-night";
      for (const picture of document.querySelectorAll(`${scene} picture`)) {
        const image = day.cloneNode() as HTMLImageElement;
        image.src = phone.matches
          ? picture.querySelector("source")!.srcset
          : picture.querySelector("img")!.src;
        night.append(image);
      }
      layer.append(night);
    }
    const images = [...hero.querySelectorAll<HTMLImageElement>(".at-night img")];
    await Promise.allSettled(images.map((image) => image.decode()));
  }

  async function setNight(isNight: boolean) {
    house.night = isNight;
    moon.setAttribute("aria-pressed", String(isNight));
    hero.classList.toggle("night-time", isNight);
    for (const a of present()) a.greeted = false;
    if (stillness.matches) {
      for (const a of present()) {
        const sleeps = isNight && !a.nightOwl;
        if (sleeps) fallAsleep(a);
        else getUp(a);
        a.bot.style.setProperty("--eye", sleeps ? "0.08" : "1");
      }
      return;
    }
    // One lamp after the other, from the ground up, slower than three changes a second.
    const floors = withRoom().toSorted((a, b) => b.root.offsetTop - a.root.offsetTop);
    for (const a of floors) {
      await ambience.wait(isNight ? 420 : 340);
      if (a.away) {
        leaveRoom(a);
        continue;
      }
      if (isNight && !a.nightOwl) fallAsleep(a);
      else if (a.asleep) getUp(a);
      else continue;
      turns.release(a);
      a.root.classList.remove("clicked");
      backToLife(a);
    }
  }

  moon.addEventListener("click", async () => {
    hasPlayed = true;
    if (performance.now() - moonClickedAt < 700) return;
    moonClickedAt = performance.now();
    endParty();
    if (!house.night) {
      await Promise.race([loadNight(), new Promise((resolve) => setTimeout(resolve, 400))]);
    }
    void ambience.play(() => setNight(!house.night));
  });

  /* The party */

  function endParty() {
    if (!house.party) return;
    house.party = false;
    for (const a of present()) {
      a.greeted = false;
      if (house.night && !a.nightOwl) fallAsleep(a);
      else light(a, true);
      backToLife(a);
    }
    for (const a of withRoom()) if (a.away) leaveRoom(a);
    void lift.serve();
  }

  /** Everyone dances, the roof jumps, and at night the lamps keep a slow beat. */
  async function celebrate() {
    house.party = true;
    try {
      const everyone = present().toSorted(
        (a, b) => a.root.offsetTop - b.root.offsetTop || a.root.offsetLeft - b.root.offsetLeft,
      );
      turns.clear();
      for (const [index, a] of everyone.entries()) {
        getUp(a);
        a.reactingSince = 0;
        a.root.classList.remove("clicked");
        void a.play(() => dance(a, index));
      }
      lift.juggle();
      await ambience.wait(620);
      for (const roof of root.querySelectorAll<SVGElement>(".roof")) {
        void ambience.move(
          roof,
          [
            pose(),
            { ...pose(0, -30, -2.5), offset: 0.3 },
            { ...pose(0, -24, 2), offset: 0.55, easing: FALL },
            { ...pose(0, 0, 0, 1, 0.985), offset: 0.85 },
            pose(),
          ],
          { duration: 1000, iterations: 2 },
        );
      }
      throwConfetti();
      await ambience.wait(1300);
      if (house.night) {
        for (let beat = 0; beat < 6; beat++) {
          for (const [index, a] of everyone.entries()) light(a, (index + beat) % 3 !== 0);
          await ambience.wait(640);
        }
      } else {
        await ambience.wait(3400);
      }
      for (const a of everyone) light(a, true);
      await ambience.wait(700);
    } finally {
      endParty();
    }
  }

  function throwConfetti() {
    const [middle, width, spread] = phone.matches ? [-151, 120, 10] : [0, 240, 34];
    for (let i = 0; i < 16; i++) {
      const x = middle + (i / 15 - 0.5) * 2 * width;
      const fall = Math.abs(x) * 0.5;
      const top = -18 - between(0, spread) + Math.abs(x) * 0.4;
      void ambience.effect(
        DRAWINGS.confetti(CONFETTI[i % CONFETTI.length]!),
        [
          { ...pose(middle, 40, 0, 0.6), easing: EASE_OUT },
          { ...pose(x * 0.8, top, between(-200, 200), 1.1), offset: 0.25 },
          { ...pose(x, 150 + fall, between(-500, 500), 1.1), opacity: 1, offset: 0.85 },
          pose(x, 200 + fall, 0, 1.1),
        ],
        { duration: between(2600, 3600), delay: i * 30 },
      );
    }
  }

  /* Colette travels down the page */

  const colette = residents.get("colette")!;

  /** Her gesture ends first. The folder goes back to the lift, and nobody calls her any more. */
  async function seeOut() {
    const a = colette;
    if (a.away) return;
    const isBusy = turns.isHeldBy(a) || a.reactingSince > 0 || a.asleep || house.party;
    a.away = true;
    a.turn++;
    a.reactingSince = 0;
    getUp(a);
    lift.skip(a);
    turns.release(a);
    a.root.classList.remove("clicked");
    void a.rest(SETTLE).catch(ignoreInterruption);
    // Not on the clock of the house, which stops when the house is off the screen.
    if (isBusy) await new Promise((resolve) => setTimeout(resolve, SETTLE));
    // Back in the meantime.
    if (!a.away) return;
    a.stop();
    leaveRoom(a);
  }

  function welcome() {
    const a = colette;
    if (!a.away) return;
    a.away = false;
    // Without movement, `restart` has already put everyone where they belong.
    if (stillness.matches) return;
    getUp(a);
    // At night she goes to sleep soon.
    a.acts = 2;
    void live(a);
  }

  /* Small signs of life */

  /** The others hardly move: a blink from time to time, one at a time. */
  async function blinkNowAndThen() {
    try {
      for (;;) {
        await blinks.wait(between(2800, 4600));
        const idle = present().filter(
          (a) => !turns.isHeldBy(a) && !a.asleep && a.reactingSince === 0,
        );
        pick(idle)?.blink();
      }
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      ignoreInterruption(error);
    }
  }

  /** A ring taps an inhabitant, who jumps: they can be clicked. Three times at most. */
  async function showHint() {
    try {
      for (const name of ["felix", "nour", "marin"] as const) {
        await hint.wait(name === "felix" ? 6500 : 11_000);
        if (hasPlayed || house.night) return;
        await turns.take(hint);
        const a = residents.get(name)!;
        const [x, y] = [a.x + 50, a.y + 55];
        void hint.move(
          a.ring,
          [
            { ...pose(x, y, 0, 1.25), opacity: 0 },
            { ...pose(x, y, 0, 0.45), opacity: 0.95, offset: 0.45 },
            { ...pose(x, y, 0, 0.4), opacity: 0.95, offset: 0.55 },
            { ...pose(x, y, 0, 1.15), opacity: 0 },
          ],
          { duration: 900, fill: "none" },
        );
        await hint.wait(470);
        a.bounce([pose(0, 0, 0, 1.1, 0.88), pose(0, -12, 0, 0.96, 1.06), pose()], 420);
        await hint.wait(450);
        turns.release(hint);
      }
    } catch (error) {
      turns.release(hint);
      if (!(error instanceof Error)) throw error;
      ignoreInterruption(error);
    }
  }

  /** The eyes follow the mouse. */
  function followPointer() {
    let pointer: PointerEvent | null = null;
    const look = () => {
      const { clientX, clientY } = pointer!;
      pointer = null;
      const boxes = present().map((a) => [a, a.button.getBoundingClientRect()] as const);
      for (const [a, box] of boxes) {
        const x = clientX - box.left - box.width / 2;
        const y = clientY - box.top - box.height * 0.6;
        const distance = Math.hypot(x, y) || 1;
        const pull = (Math.min(1, distance / 90) * a.gaze) / distance;
        a.bot.style.setProperty("--look-x", (x * pull * 4).toFixed(2));
        a.bot.style.setProperty("--look-y", (y * pull * 3.4).toFixed(2));
      }
    };
    hero.addEventListener(
      "pointermove",
      (event) => {
        if (stillness.matches) return;
        if (!pointer) requestAnimationFrame(look);
        pointer = event;
      },
      { passive: true },
    );
  }

  /* Start, and start again when the layout or the motion setting changes */

  function restart() {
    for (const actor of [...residents.values(), ambience, hint, blinks]) actor.stop();
    lift.reset();
    chimney.reset();
    turns.clear();
    house.party = false;
    const unit = Number.parseFloat(getComputedStyle(inside).fontSize) / 100;
    for (const a of residents.values()) {
      a.reactingSince = 0;
      a.root.classList.remove("clicked");
      a.narrow = phone.matches;
      a.nightOwl = a.name === (phone.matches ? "marin" : "paul");
      // The moon may have been interrupted halfway, and the phone has another night owl.
      if (house.night && !a.nightOwl) fallAsleep(a);
      else getUp(a);
      a.x = a.button.offsetLeft / unit;
      a.y = a.button.offsetTop / unit;
      a.bot.style.setProperty("--eye", stillness.matches && a.asleep ? "0.08" : "1");
    }
    // The wide and the narrow layout do not show the same pictures.
    if (house.night) void loadNight();
    if (stillness.matches) return;
    // Time to read the title first.
    for (const a of present()) void live(a, a.name === "felix" ? 2400 : between(3000, 6000));
    void lift.serve(9000);
    void blinkNowAndThen();
    if (!phone.matches) void chimney.smoke();
    if (!hasPlayed) void showHint();
  }

  for (const a of residents.values()) {
    a.button.addEventListener("click", () => touch(a));
    a.lamp?.addEventListener("click", () => pullLamp(a));
  }
  find(".lift").addEventListener("click", () => {
    hasPlayed = true;
    lift.ride();
  });
  find(".chimney-stack").addEventListener("click", () => {
    hasPlayed = true;
    chimney.click();
  });
  for (const button of hero.querySelectorAll("button")) button.disabled = false;
  if (matchMedia("(hover: hover)").matches) followPointer();

  // Nothing runs while nobody is looking.
  let isOnScreen = false;
  const updatePause = () => setPaused(!isOnScreen || document.hidden);
  new IntersectionObserver(
    (entries) => {
      isOnScreen = entries.at(-1)!.isIntersecting;
      updatePause();
    },
    { threshold: 0.05 },
  ).observe(root);
  document.addEventListener("visibilitychange", updatePause);

  phone.addEventListener("change", restart);
  // A wider window shows a picture that had no night yet.
  matchMedia("(min-width: 1200px)").addEventListener("change", () => {
    if (house.night) void loadNight();
  });
  stillness.addEventListener("change", restart);
  restart();
  return { seeOut, welcome };
}
