const VISIBLE_RATIO = 0.35;
const DEFAULT_HOLD_MS = 3200;
const FIRST_STEP_MS = 400;

function player(root: HTMLElement) {
  const nodes = [...root.querySelectorAll<HTMLElement>("[data-step],[data-swap]")];
  const stepOf = (node: HTMLElement) => Number(node.dataset.step ?? node.dataset.swap);
  const last = Math.max(...nodes.map(stepOf));
  const pace = Number(root.dataset.pace);
  const hold = Number(root.dataset.hold ?? DEFAULT_HOLD_MS);
  let step = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const show = (upTo: number) => {
    for (const node of nodes) node.classList.toggle("on", stepOf(node) <= upTo);
  };
  const restart = () => {
    root.classList.add("snap");
    step = 0;
    show(0);
    void root.offsetWidth;
    root.classList.remove("snap");
    timer = setTimeout(advance, pace);
  };
  const advance = () => {
    if (step < last) {
      show(++step);
      timer = setTimeout(advance, pace);
    } else {
      timer = setTimeout(restart, hold);
    }
  };

  root.classList.add("armed");
  return {
    play() {
      timer ??= setTimeout(advance, FIRST_STEP_MS);
    },
    pause() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

export function startScenes() {
  const roots = document.querySelectorAll<HTMLElement>("[data-scene]");
  if (roots.length === 0 || typeof IntersectionObserver === "undefined") return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const players = new Map([...roots].map((root) => [root, player(root)] as const));
  const visibility = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        target.classList.toggle("live", isIntersecting);
        const scene = players.get(target as HTMLElement)!;
        if (isIntersecting) scene.play();
        else scene.pause();
      }
    },
    { threshold: VISIBLE_RATIO },
  );
  roots.forEach((root) => visibility.observe(root));
}
