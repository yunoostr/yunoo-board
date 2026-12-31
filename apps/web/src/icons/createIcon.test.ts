import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { createIcon } from "./createIcon";

const SampleIcon = createIcon("sample", [
  [
    "path",
    {
      d: "M4 4H20",
      stroke: "currentColor",
      strokeWidth: "1.5",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      key: "0",
    },
  ],
  ["path", { d: "M12 16H12.01", stroke: "currentColor", strokeWidth: "2", key: "1" }],
  ["circle", { cx: 8, cy: 8, r: 1, fill: "currentColor", key: "2" }],
]);

describe("createIcon", () => {
  it("leaves the stroke to the svg, so a prop, a class or a theme can change it", () => {
    expect(renderToStaticMarkup(createElement(SampleIcon, { strokeWidth: 2.5 }))).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-sample" aria-hidden="true"><path d="M4 4H20"></path><path d="M12 16H12.01" stroke-width="2"></path><circle cx="8" cy="8" r="1" fill="currentColor" stroke="none"></circle></svg>',
    );
  });

  it("takes a size, a color and classes", () => {
    const markup = renderToStaticMarkup(
      createElement(SampleIcon, { size: 12, color: "red", className: "size-3" }),
    );
    expect(markup).toContain('width="12" height="12"');
    expect(markup).toContain('stroke="red" stroke-width="1.75"');
    expect(markup).toContain('class="lucide lucide-sample size-3"');
  });

  it("stays readable by a screen reader once it has a name", () => {
    const markup = renderToStaticMarkup(createElement(SampleIcon, { "aria-label": "Sample" }));
    expect(markup).toContain('aria-label="Sample"');
    expect(markup).not.toContain("aria-hidden");
  });
});
