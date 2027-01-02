// What each section does the first time it is seen. One scene at a time. Of the text, only the
// headings move: they slide up beside the scenes, without waiting for a turn.
// At rest the page shows the end of every scene, so a scene that does not play hides nothing.
export const EASE_OUT = "cubic-bezier(.23,1,.32,1)";
export const EASE_IN_OUT = "cubic-bezier(.77,0,.175,1)";
const FALL = "cubic-bezier(.5,0,.75,0)";
const SWAY = "ease-in-out";

export interface Step {
  target: Element | null | undefined;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
}

export interface Scene {
  root: Element;
  /** Share of `root` on screen before the scene plays. */
  ratio: number;
  steps: Step[];
  /** Plays as soon as it enters the screen, whatever else is playing. */
  heading?: true;
}

/** Where the page has margins for Colette to travel in, and the evening scene holds still. */
export const WIDE_JOURNEY = "(min-width: 1200px) and (min-height: 640px)";

export const isShown = (element: Element) => element.getClientRects().length > 0;
export const bot = (root: Element | null | undefined, name: string) =>
  root?.querySelector(`.bot[data-bot="${name}"]`);

const move = (transform: string, rest: Keyframe = {}): Keyframe => ({ transform, ...rest });
const turns = (...angles: number[]) => angles.map((angle) => move(`rotate(${angle}deg)`));

export const hop = (target: Step["target"], delay = 0, height = 9): Step => ({
  target,
  keyframes: [
    move("none"),
    move(`translateY(${-height}px)`, { offset: 0.4, easing: FALL }),
    move("none"),
  ],
  options: { duration: 380, delay, easing: EASE_OUT, fill: "none" },
});

/** The light of a room comes on. */
const lightUp = (target: Step["target"], delay: number): Step => ({
  target,
  keyframes: [{ opacity: 0.42 }, { opacity: 0.42, offset: 0.6 }, { opacity: 0 }],
  options: { duration: 220, delay, easing: "linear" },
});

/** Share of `root` that must be visible. A scene taller than the screen can never show it all. */
export const visibleRatio = (wanted: number, rootHeight: number, viewportHeight: number): number =>
  Math.min(wanted, (0.9 * viewportHeight) / Math.max(1, rootHeight));

/** The shares at which the browser reports a scene. Without its own share, a scene much taller than
 *  the screen would stay in its first pose: none of the usual ones can be reached. */
export const reportedShares = (
  scenes: readonly { ratio: number; height: number }[],
  viewportHeight: number,
): number[] => [
  0,
  0.2,
  0.35,
  0.45,
  0.55,
  0.6,
  0.7,
  0.75,
  0.9,
  1,
  ...scenes.map(({ ratio, height }) => visibleRatio(ratio, height, viewportHeight)),
];

type Report = Pick<IntersectionObserverEntry, "isIntersecting" | "intersectionRatio">;

/** Whether the observer sees enough of a scene for it to play. */
const isSeen = (report: Report, wanted: number): boolean =>
  report.isIntersecting && report.intersectionRatio >= wanted - 0.01;

/** Whether a scene may take its first pose and wait, when the observer first reports it. */
export const canWait = (
  { heading, ratio }: Pick<Scene, "heading" | "ratio">,
  report: Report & { boundingClientRect: Pick<DOMRectReadOnly, "top" | "height"> },
  viewportHeight: number,
): boolean => {
  const { top, height } = report.boundingClientRect;
  // The observer does not report again what it already sees, and the scene would keep its first
  // pose. It can see lower than `innerHeight` when the address bar of a phone folds.
  if (isSeen(report, visibleRatio(ratio, height, viewportHeight))) return false;
  // A heading fades in: one that already shows, even by its first line, must stay.
  return top > viewportHeight * (heading ? 1 : 0.92);
};

/** `travels`: Colette goes down the page with the scroll position. */
export function buildScenes(home: Element, travels = false): Scene[] {
  const scenes: Scene[] = [];
  const scene = (root: Element | null | undefined, ratio: number, steps: Step[]) => {
    if (root) scenes.push({ root, ratio, steps });
  };
  const all = (root: Element | null | undefined, selector: string) => [
    ...(root?.querySelectorAll(selector) ?? []),
  ];
  const onPhone = matchMedia("(max-width: 599.98px)").matches;
  const onDesktop = matchMedia("(min-width: 1200px)").matches;

  // The rooms light up one after the other, and the folder follows.
  const rooms = all(home, ".handoff-rooms > .art").find(isShown);
  const workers = ["zoe", "felix", "nour"];
  const roomLights = all(rooms, ".darkness");
  if (onPhone) {
    for (const [index, line] of all(home, ".handoff-steps li").entries()) {
      scene(line, 0.6, [lightUp(roomLights[index], 60), hop(bot(rooms, workers[index]!), 260)]);
    }
  } else {
    scene(home.querySelector(".handoff"), 0.45, [
      ...roomLights.map((light, index) => lightUp(light, 80 + index * 760)),
      ...workers.map((name, index) => hop(bot(rooms, name), 300 + index * 760)),
      ...all(rooms, ".folder").map((target, index) => ({
        target,
        keyframes: [
          move("translateX(-86px)", { opacity: 0 }),
          { opacity: 1, offset: 0.25 },
          move("none", { opacity: 1 }),
        ],
        options: { duration: 440, delay: 480 + index * 760, easing: EASE_IN_OUT },
      })),
      {
        target: rooms?.querySelector(".letter"),
        keyframes: [move("translate(-44px,14px)", { opacity: 0 }), move("none", { opacity: 1 })],
        options: { duration: 420, delay: 2150, easing: EASE_OUT },
      },
    ]);
  }

  // Colette comes up from behind the window with the letter. On a wide screen she walks there.
  const inbox = home.querySelector(".inbox");
  const walksThere = travels && matchMedia(WIDE_JOURNEY).matches;
  scene(walksThere ? null : inbox, 0.55, [
    {
      target: inbox?.querySelector(".inbox-bot"),
      keyframes: [
        move(`translateY(${onPhone ? 190 : 300}px)`),
        move(`translateY(${onPhone ? -5 : -16}px)`, { offset: 0.6 }),
        move("none"),
      ],
      options: { duration: 760, delay: 60, easing: SWAY },
    },
    {
      target: inbox?.querySelector(".inbox-letter"),
      keyframes: [
        move("translateY(90px) rotate(24deg)", { opacity: 0 }),
        move("translateY(-34px) rotate(-10deg)", { opacity: 1, offset: 0.45 }),
        move("none"),
      ],
      options: { duration: 700, delay: 420, easing: SWAY },
    },
  ]);

  // Nour looks in, then comes in. The notes swing.
  const memory = home.querySelector(".memory");
  scene(memory, 0.55, [
    {
      target: bot(memory, "nour"),
      keyframes: [
        move("translateX(-112%)"),
        move("translateX(-52%) rotate(8deg)", { offset: 0.35 }),
        move("translateX(-52%) rotate(8deg)", { offset: 0.55 }),
        move("none"),
      ],
      options: { duration: 1150, delay: 60, easing: SWAY },
    },
    {
      target: memory?.querySelector(".notes"),
      keyframes: turns(-5, 3, -1.5, 0).map((frame, index) => ({
        ...frame,
        offset: [0, 0.35, 0.65, 1][index],
      })),
      options: { duration: 900, delay: 700, easing: SWAY },
    },
  ]);

  // The clock swings, its hands run to eight, and Paul starts.
  const clock = home.querySelector(".automations");
  const hand = (selector: string, from: number, to: number): Step => ({
    target: clock?.querySelector(selector),
    keyframes: turns(from, to),
    options: { duration: 1300, delay: 200, easing: EASE_IN_OUT },
  });
  scene(clock, 0.6, [
    {
      target: clock?.querySelector(".clock-body"),
      keyframes: turns(0, 7, -5, 3, -1.5, 0),
      options: { duration: 1900, delay: 100, easing: SWAY },
    },
    hand(".minute-hand", -570, 360),
    hand(".hour-hand", 162, 240),
    hop(bot(clock, "paul"), 1500, 16),
  ]);

  // Three ideas dealt from one pile, then the choice.
  const design = home.querySelector(".design");
  scene(design, 0.5, [
    ...all(design, ".idea").map((target, index) => ({
      target,
      keyframes: [
        move(`translate(${(1 - index) * 128}%, 10%) rotate(${(index - 1) * 5}deg)`),
        move("none"),
      ],
      options: { duration: 620, delay: 80, easing: EASE_OUT },
    })),
    {
      target: design?.querySelector(".pin"),
      keyframes: [
        move("translateY(-60px) scale(1.4)", { opacity: 0 }),
        move("none", { opacity: 1, offset: 0.7 }),
        move("scale(1.25,.8)", { offset: 0.82 }),
        move("none"),
      ],
      options: { duration: 460, delay: 700, easing: "ease-in" },
    },
    {
      target: design?.querySelector(".design-bot"),
      keyframes: [move("translateY(105%)"), move("translateY(-8%)", { offset: 0.6 }), move("none")],
      options: { duration: 560, delay: 1000, easing: SWAY },
    },
    {
      target: design?.querySelector(".design-comment"),
      keyframes: [move("scale(.9) translateY(14px)"), move("none")],
      options: { duration: 320, delay: 1180, easing: EASE_OUT },
    },
  ]);

  // Three houses come out of the ground.
  scene(
    home.querySelector(".spaces"),
    0.7,
    all(home, ".spaces .small-house").map((target, index) => ({
      target,
      keyframes: [
        move("scaleY(0)"),
        move("scaleY(1.12)", { offset: 0.6 }),
        move("scaleY(.96)", { offset: 0.8 }),
        move("none"),
      ],
      options: { duration: 560, delay: 80 + index * 190, easing: "ease-out" },
    })),
  );
  // Each key swings at its own pace.
  scene(
    home.querySelector(".plan"),
    0.7,
    all(home, ".plan .key").map((target, index) => ({
      target,
      keyframes: turns(...[22, -15, 10, -6, 3, 0].map((angle) => (index === 1 ? -angle : angle))),
      options: { duration: 1500 + index * 260, delay: 40 + index * 70, easing: SWAY },
    })),
  );
  // The plan unrolls.
  const source = home.querySelector(".source");
  scene(source, 0.6, [
    {
      target: source?.querySelector(".blind"),
      keyframes: [move("none", { opacity: 1 }), move("translateX(100%)", { opacity: 1 })],
      options: { duration: 1300, delay: 60, easing: EASE_IN_OUT },
    },
  ]);

  // The computer goes dark. The server lights up, floor by floor.
  const computer = home.querySelector(".computer");
  const server = home.querySelector(".night-server");
  scene(computer, 0.75, [
    {
      target: computer?.querySelector(".dark-windows path"),
      keyframes: [{ fill: "#ffe38f" }, { fill: "#4f5da6" }],
      options: { duration: 260, delay: 500, easing: EASE_OUT },
    },
  ]);
  scene(server, 0.75, [
    ...all(server, ".darkness")
      .reverse()
      .map((light, index) => lightUp(light, 120 + index * 420)),
    hop(bot(server, "zoe"), 320),
    hop(bot(server, "paul"), 740),
    {
      target: server?.querySelector(".beacon"),
      keyframes: [1, 0.15, 1, 0.15, 1].map((opacity) => ({ opacity })),
      options: { duration: 1500, delay: 1300, easing: SWAY },
    },
  ]);
  const phone = home.querySelector(".phone-card");
  scene(phone, 0.65, [
    {
      target: phone?.querySelector(".phone-body"),
      keyframes: turns(0, -2.5, 2.5, -2, 2, -1, 0),
      options: { duration: 420, delay: 300, easing: "linear", fill: "none" },
    },
  ]);

  // Everyone comes out of a box. Scrolling leads this one, where the browser can.
  if (!CSS.supports("animation-timeline: view()")) {
    for (const system of all(home, ".system")) {
      scene(system, 0.75, [
        {
          target: system.querySelector(".bot"),
          keyframes: [
            move("translateY(120%)"),
            move("translateY(38%)", { offset: 0.3 }),
            move("translateY(38%)", { offset: 0.48, easing: EASE_OUT }),
            move("translateY(-7%)", { offset: 0.72, easing: FALL }),
            move("none"),
          ],
          options: { duration: 1050, delay: 60, easing: SWAY },
        },
        {
          target: system.querySelector(".art"),
          keyframes: turns(0, -1.5, 1.5, -1, 0),
          options: { duration: 380, delay: 120, easing: "linear", fill: "none" },
        },
      ]);
    }
  }
  const install = home.querySelector(".install");
  scene(install, 0.7, [
    ...all(install, ".darkness")
      .reverse()
      .map((light, index) => lightUp(light, 80 + index * 340)),
    hop(bot(install, "paul"), 300),
  ]);

  // The answer comes out of the machine, notch by notch, and Marin jumps.
  if (onDesktop) {
    const questions = home.querySelector(".faq");
    scene(questions, 0.45, [
      {
        target: questions?.querySelector("details[open] .answer"),
        keyframes: [
          move("translateY(46%)", { clipPath: "inset(0 0 46% 0)" }),
          move("none", { clipPath: "inset(0)" }),
        ],
        options: { duration: 900, delay: 80, easing: "steps(9)" },
      },
      hop(bot(home.querySelector(".faq-typewriter"), "marin"), 940, 20),
    ]);
  } else {
    const desk = home.querySelector(".faq-desk");
    scene(desk, 0.45, [hop(all(desk, ".bot").find(isShown), 100, 12)]);
  }

  // Three heads come up behind the fanlight. The bell shakes.
  const doorstep = home.querySelector(".doorstep");
  const door = all(doorstep, ".door").find(isShown);
  scene(doorstep, 0.75, [
    ...all(door, ".fanlight .bot").map((target, index) => ({
      target,
      keyframes: [
        move("translateY(70px)"),
        move("translateY(-7px)", { offset: 0.6 }),
        move("none"),
      ],
      options: { duration: 460, delay: 120 + index * 170, easing: SWAY },
    })),
    {
      target: doorstep?.querySelector(".bell"),
      keyframes: turns(0, -5, 5, -4, 4, -2, 0),
      options: { duration: 480, delay: 900, easing: "linear", fill: "none" },
    },
  ]);

  for (const root of all(home, ".card-text :is(h2, h3), .faq h2, h2.big")) {
    scenes.push({
      root,
      ratio: 0,
      heading: true,
      steps: [
        {
          target: root,
          keyframes: [move("translateY(20px)", { opacity: 0 }), move("none", { opacity: 1 })],
          options: { duration: 500, easing: EASE_OUT },
        },
      ],
    });
  }
  return scenes;
}

/** `armed`: waits for its turn in its first pose, still below the screen. */
type Phase = "new" | "armed" | "waiting" | "playing" | "done";

/** Longest wait behind another scene. */
const PATIENCE = 900;

/** Plays each scene once. A scene takes its first pose only while it is still below the screen, so
 *  nothing disappears under the eyes of the visitor. */
export function playScenes(scenes: Scene[]) {
  const states = new Map(
    scenes.map((scene) => [
      scene.root,
      { scene, phase: "new" as Phase, animations: [] as Animation[] },
    ]),
  );
  type State = typeof states extends Map<Element, infer Value> ? Value : never;
  let playing = 0;

  const finish = (state: State) => {
    for (const animation of state.animations) animation.cancel();
    state.animations = [];
    state.phase = "done";
    observer.unobserve(state.scene.root);
  };
  const arm = (state: State) => {
    state.phase = "armed";
    state.animations = state.scene.steps.flatMap(({ target, keyframes, options }) => {
      if (!target) return [];
      // The easing goes from one pose to the next, not over the whole animation.
      const { easing, ...timing } = options;
      const animation = target.animate(
        keyframes.map((frame) => ({ easing, ...frame })),
        { fill: "both", ...timing },
      );
      animation.pause();
      return [animation];
    });
  };
  const start = async (state: State) => {
    state.phase = "playing";
    for (const animation of state.animations) animation.play();
    await Promise.allSettled(state.animations.map(({ finished }) => finished));
    if (state.phase === "playing") finish(state);
  };
  const play = (state: State) => {
    if (state.phase !== "waiting") return;
    playing++;
    void start(state).then(() => {
      playing--;
      next();
    });
  };
  const next = () => {
    if (playing > 0) return;
    for (const state of states.values()) {
      if (state.phase === "waiting") return play(state);
    }
  };

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const state = states.get(entry.target)!;
        const { top, bottom, height } = entry.boundingClientRect;
        if (state.phase === "done") continue;
        if (state.phase === "new") {
          if (canWait(state.scene, entry, innerHeight)) arm(state);
          else finish(state);
          continue;
        }
        if (bottom < 0) {
          finish(state);
          continue;
        }
        if (state.phase !== "armed" || !entry.isIntersecting) continue;
        if (state.scene.heading) {
          // Reached by a jump (a link, the End key) and not from the bottom edge: it is just there.
          if (top < innerHeight * 0.75) finish(state);
          else void start(state);
          continue;
        }
        // Seen enough, or already near the top of the screen after a long jump.
        const wanted = visibleRatio(state.scene.ratio, height, innerHeight);
        if (top > innerHeight * 0.25 && !isSeen(entry, wanted)) continue;
        state.phase = "waiting";
        next();
        setTimeout(() => play(state), PATIENCE);
      }
    },
    {
      threshold: reportedShares(
        scenes.map(({ root, ratio }) => ({ ratio, height: root.getBoundingClientRect().height })),
        innerHeight,
      ),
    },
  );
  for (const root of states.keys()) observer.observe(root);

  const stop = () => {
    for (const state of states.values()) finish(state);
  };
  addEventListener("beforeprint", stop);
  // A phone turned on its side: the shares were counted for the other layout.
  matchMedia("(orientation: portrait)").addEventListener("change", stop);
  return { isPlaying: () => playing > 0, stop };
}
