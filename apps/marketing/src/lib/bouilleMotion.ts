const BIG_SIZE = 44;
const GAZE_REACH = 5;
const GAZE_FALLOFF = 400;
const BLINK_MS = 140;
const JOY_MS = 900;

export function gaze(dx: number, dy: number) {
  const distance = Math.hypot(dx, dy) || 1;
  const reach = Math.min(1, distance / GAZE_FALLOFF) * GAZE_REACH;
  return { x: (dx / distance) * reach, y: (dy / distance) * reach * 0.8 };
}

export function startBouilles() {
  const bouilles = document.querySelectorAll<SVGSVGElement>("[data-bouille]");
  if (bouilles.length === 0 || typeof IntersectionObserver === "undefined") return;

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const awake = new Set<SVGSVGElement>();
  const big = () => [...awake].filter((el) => el.classList.contains("big"));

  const visibility = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting, boundingClientRect } of entries) {
      const el = target as SVGSVGElement;
      el.classList.toggle("live", isIntersecting);
      el.classList.toggle("big", boundingClientRect.width >= BIG_SIZE);
      if (isIntersecting) awake.add(el);
      else awake.delete(el);
    }
  });
  bouilles.forEach((el) => visibility.observe(el));

  let pointer: PointerEvent | undefined;
  let frame = 0;
  const follow = () => {
    frame = 0;
    if (!pointer || reduced.matches) return;
    const moves = big().map((el) => {
      const rect = el.getBoundingClientRect();
      return {
        eyes: el.querySelector<SVGGElement>(".eyes"),
        ...gaze(
          pointer!.clientX - (rect.left + rect.width / 2),
          pointer!.clientY - (rect.top + rect.height / 2),
        ),
      };
    });
    for (const { eyes, x, y } of moves) {
      if (eyes) eyes.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)`;
    }
  };
  addEventListener(
    "pointermove",
    (event) => {
      pointer = event;
      if (!frame) frame = requestAnimationFrame(follow);
    },
    { passive: true },
  );

  addEventListener("click", (event) => {
    const el = (event.target as Element).closest<SVGSVGElement>("[data-bouille]");
    if (!el || reduced.matches) return;
    el.classList.remove("is-joy");
    void el.getBoundingClientRect();
    el.classList.add("is-joy");
    setTimeout(() => el.classList.remove("is-joy"), JOY_MS);
  });

  document.addEventListener("visibilitychange", () => {
    document.documentElement.toggleAttribute("data-tab-hidden", document.hidden);
  });

  const blink = () => {
    const candidates = big();
    if (candidates.length > 0 && !document.hidden && !reduced.matches) {
      const el = candidates[Math.floor(Math.random() * candidates.length)]!;
      el.classList.add("is-blink");
      setTimeout(() => el.classList.remove("is-blink"), BLINK_MS);
    }
    setTimeout(blink, 2500 + Math.random() * 3500);
  };
  setTimeout(blink, 2000);
}
