import { drawFigure, restingBody } from "@yunoo/client-runtime/bouille/figure";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import { BotId, BotYunooPicture, EnvironmentId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { BotFace } from "./BotFace";

vi.mock("react-native", () => import("./testing/drawingStubs"));
vi.mock("react-native-svg", () => import("./testing/drawingStubs"));
vi.mock("react-native-reanimated", () => import("./testing/drawingStubs"));
vi.mock("../state/assets", () => ({ useBotPhotoUrl: () => null }));

const decode = Schema.decodeUnknownSync(BotYunooPicture);

/** The body's outline and color, for a picture as the server sends it. */
const face = async (picture: typeof BotYunooPicture.Encoded) => {
  const bot: ShownBot = {
    id: BotId.make("otto"),
    name: "Otto",
    role: "",
    picture: decode(picture),
    projects: [],
    updatedAt: "2026-12-29T10:00:00.000Z",
  };
  const element = document.createElement("div");
  const root = createRoot(element);
  await act(async () =>
    root.render(
      <BotFace environmentId={EnvironmentId.make("mac")} bot={bot} mood="idle" size={40} />,
    ),
  );
  const paths = [...element.querySelectorAll("path")].map((path) => path.getAttribute("d"));
  const fills = [...element.querySelectorAll("path")].map((path) => path.getAttribute("fill"));
  await act(async () => root.unmount());
  return { paths, fills };
};

it("draws the bot's own shape, color and accessory", async () => {
  const drawn = await face({
    kind: "yunoo",
    color: "#f08a3c",
    accessory: "magnifier",
    look: { shape: "ears", color: "#f3cb3e", accessory: "flask" },
  });
  const body = restingBody("ears", "idle");
  const flask = drawFigure({
    form: "ears",
    color: "#f3cb3e",
    accessory: "flask",
    state: "idle",
    size: 40,
  }).accessory!.objects[0]!.shapes.flatMap((shape) =>
    shape.tag === "path" ? [shape.props.d] : [],
  );
  expect(drawn.paths).toEqual(expect.arrayContaining([body.shadow, body.light, ...flask]));
  expect(drawn.fills).toContain("#f3cb3e");
});

it("draws the nearest look for a choice this version does not know", async () => {
  const drawn = await face({
    kind: "yunoo",
    color: "#f08a3c",
    accessory: "beret",
    look: { shape: "cube", color: "#123456", accessory: "crown" },
  });
  expect(drawn).toEqual(await face({ kind: "yunoo", color: "#f08a3c", accessory: "beret" }));
  expect(drawn.paths).toContain(restingBody("round", "idle").shadow);
  expect(drawn.fills).toContain("#f08a3c");
});
