import { restingBody } from "@yunoo/client-runtime/bouille/figure";
import { BOT_SHAPES } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { BadgedPicture, BOUILLE_ACCESSORIES, BOUILLE_STATES, Bouille } from "./Bouille";
import { bouilleEngine } from "./bouilleEngine";

const COLORS = ["#38a8f5", "#3fb8a1", "#f08a3c", "#e5534b", "#e9e4da"];

it("draws every accessory in every state at 20, 24 and 80 px", async () => {
  await using screen = await render(
    <div style={{ display: "grid", gap: 8 }}>
      {[20, 24, 80].map((size) =>
        BOUILLE_ACCESSORIES.map((accessory, i) => (
          <div key={`${size}-${accessory}`} style={{ display: "flex", gap: 8 }}>
            {BOUILLE_STATES.map((state) => (
              <Bouille
                key={state}
                color={COLORS[i % COLORS.length]!}
                accessory={accessory}
                state={state}
                size={size}
              />
            ))}
          </div>
        )),
      )}
    </div>,
  );
  expect(screen.container.querySelectorAll("svg")).toHaveLength(
    3 * BOUILLE_ACCESSORIES.length * BOUILLE_STATES.length,
  );
  expect(screen.container.querySelector("animate, animateTransform")).toBeNull();
});

it("draws every shape in every state with its own body", async () => {
  await using screen = await render(
    <>
      {BOT_SHAPES.flatMap((shape) =>
        BOUILLE_STATES.map((state) => (
          <Bouille
            key={`${shape}-${state}`}
            still
            shape={shape}
            color="#c9b5f8"
            accessory="cap"
            state={state}
            size={36}
          />
        )),
      )}
    </>,
  );
  const bodies = [...screen.container.querySelectorAll('[data-part="shadow"]')].map((path) =>
    path.getAttribute("d"),
  );
  expect(bodies).toEqual(
    BOT_SHAPES.flatMap((shape) => BOUILLE_STATES.map((state) => restingBody(shape, state).shadow)),
  );
  expect(new Set(bodies).size).toBe(BOT_SHAPES.length * BOUILLE_STATES.length);
});

it("drops the badge symbol and the fine shapes of an accessory when small", async () => {
  await using small = await render(
    <Bouille color="#38a8f5" accessory="beret" state="working" size={16} />,
  );
  await using large = await render(
    <Bouille color="#38a8f5" accessory="beret" state="working" size={80} />,
  );
  const shapes = (c: HTMLElement) => c.querySelectorAll('[data-part="accessory"] path').length;
  expect(shapes(small.container)).toBeGreaterThan(0);
  expect(shapes(large.container)).toBeGreaterThan(shapes(small.container));
  const badge = (c: HTMLElement) => c.querySelector("[data-testid=bouille-badge]")!;
  expect(badge(small.container).children).toHaveLength(1);
  expect(badge(large.container).children.length).toBeGreaterThan(1);
});

const eyeScales = (svg: SVGSVGElement) => {
  const seen: Array<number> = [];
  const read = () => {
    const eye = svg.querySelector<SVGElement>('[data-part="eye-l"]')!;
    const y = /scale\([^,]+, ([\d.e-]+)\)/.exec(eye.style.transform)?.[1];
    if (y) seen.push(Number(y));
  };
  const observer = new MutationObserver(read);
  observer.observe(svg, { attributes: true, subtree: true, attributeFilter: ["style"] });
  return { seen, stop: () => observer.disconnect() };
};

it("animates a rendered bouille: working paints the root, done never blinks", async () => {
  vi.spyOn(Math, "random").mockReturnValue(0); // blink gap of exactly 2 s
  try {
    await using screen = await render(
      <div style={{ display: "flex", gap: 8 }}>
        <Bouille color="#38a8f5" accessory="beret" state="working" size={80} />
        <Bouille color="#38a8f5" accessory="beret" state="idle" size={80} />
        <Bouille color="#38a8f5" accessory="beret" state="done" size={80} />
      </div>,
    );
    const [working, idle, done] = [...screen.container.querySelectorAll("svg")];
    const idleEyes = eyeScales(idle!);
    const doneEyes = eyeScales(done!);
    await vi.waitFor(() => expect(working!.style.transform).not.toBe(""));
    await vi.waitFor(() => expect(Math.min(...idleEyes.seen)).toBeLessThan(0.5), {
      timeout: 4000,
    });
    expect(doneEyes.seen.filter((y) => y < 0.9)).toEqual([]);
    idleEyes.stop();
    doneEyes.stop();
  } finally {
    vi.restoreAllMocks();
  }
});

it("keeps the accessory at the small sizes of the sidebar and lists", async () => {
  for (const size of [16, 20, 24]) {
    await using screen = await render(
      <Bouille still color="#38a8f5" accessory="hardhat" state="idle" size={size} />,
    );
    expect(screen.container.querySelector('path[fill="#f6c445"]')).not.toBeNull();
  }
});

it("a still bouille never reaches the engine", async () => {
  const track = vi.spyOn(bouilleEngine, "track");
  await using screen = await render(
    <Bouille still color="#38a8f5" accessory="glasses" state="idle" size={24} />,
  );
  expect(screen.container.querySelector("svg")).not.toBeNull();
  expect(track).not.toHaveBeenCalled();
  track.mockRestore();
});

it("keeps animating after a switch from done to working and back", async () => {
  const bouille = (state: "done" | "working") => (
    <Bouille color="#38a8f5" accessory="beret" state={state} size={80} />
  );
  await using screen = await render(bouille("done"));
  const svg = screen.container.querySelector("svg")!;
  const part = (name: string) => svg.querySelector<SVGElement>(`[data-part="${name}"]`)!;
  expect(part("open").getAttribute("opacity")).toBe("0");
  expect(part("joy").hasAttribute("opacity")).toBe(false);
  await screen.rerender(bouille("working"));
  expect(part("open").hasAttribute("opacity")).toBe(false);
  await vi.waitFor(() => expect(svg.style.transform).not.toBe(""));
  svg.dispatchEvent(new MouseEvent("click"));
  await vi.waitFor(() =>
    expect(svg.querySelector<SVGElement>('[data-part="joy"]')!.style.opacity).toBe("1"),
  );
});

it("bends the body from one state to the next and ends on the pose of the new one", async () => {
  const bouille = (state: "idle" | "error") => (
    <Bouille color="#38a8f5" accessory="cap" state={state} size={80} />
  );
  await using screen = await render(bouille("idle"));
  const svg = screen.container.querySelector("svg")!;
  const outline = () => svg.querySelector('[data-part="shadow"]')!.getAttribute("d");
  const hat = () => svg.querySelector<SVGElement>('[data-part="accessory"]')!.style.transform;
  await vi.waitFor(() => expect(svg.style.transform).not.toBe(""));
  await screen.rerender(bouille("error"));
  // The hat is still near its old place: the drawing of the new state has not jumped there.
  expect(outline()).not.toBe(restingBody("round", "error").shadow);
  expect(hat()).not.toBe("");
  await vi.waitFor(() => expect(outline()).toBe(restingBody("round", "error").shadow), {
    timeout: 3000,
  });
  expect(hat()).toBe("");
});

it("turns the hat with the head when a drop leans the other way", async () => {
  const bouille = (state: "idle" | "waiting" | "working") => (
    <Bouille shape="drop" color="#38a8f5" accessory="cap" state={state} size={40} />
  );
  await using screen = await render(bouille("waiting"));
  const svg = screen.container.querySelector("svg")!;
  const hat = () => svg.querySelector<SVGElement>('[data-part="accessory"]')!.style.transform;
  await vi.waitFor(() => expect(svg.style.transform).not.toBe(""));
  await screen.rerender(bouille("working"));
  expect(hat()).toMatch(/rotate\(-\d/);
  await vi.waitFor(() => expect(hat()).toBe(""), { timeout: 3000 });
});

it("cuts the face around the badge and shows a waiting bot's count instead of its ?", async () => {
  await using screen = await render(
    <div style={{ display: "flex", gap: 8 }}>
      <Bouille still color="#38a8f5" accessory="beret" state="idle" size={20} />
      <Bouille still color="#38a8f5" accessory="beret" state="waiting" size={20} count={3} />
      <Bouille still color="#38a8f5" accessory="beret" state="waiting" size={20} count={12} />
      <Bouille still color="#38a8f5" accessory="beret" state="working" size={20} count={3} />
      <Bouille still color="#38a8f5" accessory="beret" state="waiting" size={16} count={3} />
    </div>,
  );
  const [idle, three, many, working, small] = [...screen.container.querySelectorAll("svg")];
  expect(idle!.querySelector("mask, [mask]")).toBeNull();
  const masked = three!.querySelector("[mask]")!;
  expect(masked.getAttribute("mask")).toBe(`url(#${three!.querySelector("mask")!.id})`);
  expect(masked.querySelector('[data-part="body"]')).not.toBeNull();
  expect(three!.querySelector("mask")!.id).not.toBe(many!.querySelector("mask")!.id);
  expect(three!.querySelector("text")?.textContent).toBe("3");
  expect(many!.querySelector("text")?.textContent).toBe("9+");
  expect(working!.querySelector("text")).toBeNull();
  expect(small!.querySelector("[data-testid=bouille-badge]")!.children).toHaveLength(1);
});

it("pops the badge in on a change of state, never on first mount nor with reduced motion", async () => {
  const face = (state: "idle" | "working" | "waiting") => (
    <Bouille still color="#38a8f5" accessory="beret" state={state} size={48} />
  );
  await using screen = await render(face("working"));
  const badge = () => screen.container.querySelector<SVGGElement>("[data-testid=bouille-badge]");
  expect(badge()!.hasAttribute("data-pop")).toBe(false);
  await screen.rerender(face("waiting"));
  expect(badge()!.hasAttribute("data-pop")).toBe(true);
  // The animation is in index.css, under `prefers-reduced-motion: no-preference` only.
  const css = await import("../../index.css?raw");
  expect(css.default).toMatch(
    /@media \(prefers-reduced-motion: no-preference\) \{\s*\.bouille-badge\[data-pop\] \{\s*animation: bouille-badge-pop/,
  );
  await screen.rerender(face("idle"));
  expect(badge()).toBeNull();
  await screen.rerender(face("working"));
  expect(badge()!.hasAttribute("data-pop")).toBe(true);
});

it("gives a photo the same badge, cutting the photo around it", async () => {
  const photo = (state: "idle" | "waiting" | "error") => (
    <BadgedPicture state={state} size={24} count={2}>
      <img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" className="size-full" />
    </BadgedPicture>
  );
  await using screen = await render(photo("idle"));
  const holder = () => screen.container.querySelector<HTMLElement>("img")!.parentElement!;
  expect(holder().style.maskImage).toBe("");
  expect(screen.container.querySelector("[data-testid=bouille-badge]")).toBeNull();
  await screen.rerender(photo("waiting"));
  expect(holder().style.maskImage).toContain("radial-gradient");
  const badge = screen.container.querySelector("[data-testid=bouille-badge]")!;
  expect(badge.querySelector("text")?.textContent).toBe("2");
  expect(badge.hasAttribute("data-pop")).toBe(true);
  // A failed bot keeps its red badge and still shows the decisions waiting on the user.
  await screen.rerender(photo("error"));
  expect(screen.container.querySelector("[data-testid=bouille-badge] text")?.textContent).toBe("2");
});

it("shrinks the badge of a photo from 48 px, as on a bouille", async () => {
  const badge = (container: HTMLElement) =>
    container
      .querySelector("[data-testid=bouille-badge]")!
      .parentElement!.getAttribute("transform");
  for (const size of [36, 48]) {
    await using photo = await render(
      <BadgedPicture state="done" size={size}>
        <span />
      </BadgedPicture>,
    );
    await using drawn = await render(
      <Bouille still color="#38a8f5" accessory="none" state="done" size={size} />,
    );
    expect(badge(photo.container)).toBe(badge(drawn.container));
    expect(badge(photo.container) === null).toBe(size === 36);
  }
});
