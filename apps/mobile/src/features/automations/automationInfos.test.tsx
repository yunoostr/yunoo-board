import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { useInfoNames } from "./automationInfos";

function Names() {
  const nameOf = useInfoNames();
  const manual = { type: "manual" } as const;
  return [
    nameOf(["body", "customer", "first_name"], { type: "webhook" }),
    nameOf(["body", "customer", "first_name"], manual),
    nameOf(["query"], manual),
    nameOf(["body"], { type: "webhook" }),
    // Alone, it may be the description of an issue.
    nameOf(["body"], manual),
  ].join(" | ");
}

it("names what a call gave in words, also once another start is chosen", () => {
  expect(renderToStaticMarkup(<Names />)).toBe(
    "Customer › First name | Customer › First name | What it sent | What it sent | Description",
  );
});
