import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { BOUILLE_ACCESSORIES, BOUILLE_STATES, Bouille } from "./Bouille";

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
  expect(screen.container.querySelectorAll("svg")).toHaveLength(3 * 5 * 5);
  expect(screen.container.querySelector("animate, animateTransform")).toBeNull();
});

it("exposes the eyes by id, has no brows and drops the badge symbol when small", async () => {
  await using small = await render(
    <Bouille color="#38a8f5" accessory="beret" state="working" size={20} />,
  );
  await using large = await render(
    <Bouille color="#38a8f5" accessory="beret" state="working" size={80} />,
  );
  for (const part of ["eye"]) {
    for (const side of ["l", "r"]) {
      expect(large.container.querySelector(`[id$="-${part}-${side}"]`)).not.toBeNull();
    }
  }
  expect(large.container.querySelector('[id$="-eyes"]')).not.toBeNull();
  expect(large.container.querySelector('[id*="brow"], linearGradient, radialGradient')).toBeNull();
  const badge = (c: HTMLElement) => c.querySelector("[data-testid=bouille-badge]")!;
  expect(badge(small.container).children).toHaveLength(1);
  expect(badge(large.container).children.length).toBeGreaterThan(1);
});
