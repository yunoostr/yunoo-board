import { expect, it } from "@effect/vitest";
import { type DesignElement, DesignElementId } from "@yunoo/contracts";
import { DESIGN_LOOK_FILE, DESIGN_LOOK_SLOT } from "@yunoo/shared/designLook";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import { HtmlRenderBrowserError } from "../../htmlRender/headlessChrome.ts";
import * as HtmlRender from "../../htmlRender/HtmlRender.ts";
import {
  layerWorld,
  makeWorld,
  painter,
  threadId,
} from "../../mcp/toolkits/design/designTools.testkit.ts";
import * as ThreadViewers from "../../orchestration-v2/ThreadViewers.ts";
import * as PreviewBrowser from "../../preview/PreviewBrowser.ts";
import * as DesignPictures from "./DesignPictures.ts";

const element: DesignElement = {
  id: DesignElementId.make("title"),
  parentId: DesignElementId.make("page"),
  order: "a0",
  type: "text",
  version: 1,
  props: { name: "</script><script>alert(1)</script>" },
};
type Photograph = (input: {
  readonly html: string;
}) => Effect.Effect<never, HtmlRenderBrowserError>;

/** Looks at `element` with a browser that does as `photograph` says. */
const looked = (
  photograph: Photograph,
  browser: Partial<PreviewBrowser.PreviewBrowser["Service"]> = {
    executable: Effect.succeed("/chrome"),
  },
  hasPage = true,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const config = yield* ServerConfig.ServerConfig;
    const staticDir = yield* fileSystem.makeTempDirectoryScoped();
    if (hasPage) {
      const page = `<script type="application/json">${DESIGN_LOOK_SLOT}</script>`;
      yield* fileSystem.writeFileString(`${staticDir}/${DESIGN_LOOK_FILE}`, page);
    }
    const layer = DesignPictures.layer.pipe(
      Layer.provide([
        Layer.mock(HtmlRender.HtmlRender)({ photograph }),
        Layer.mock(PreviewBrowser.PreviewBrowser)(browser),
        ThreadViewers.layer,
        Layer.succeed(ServerConfig.ServerConfig, { ...config, staticDir }),
      ]),
    );
    const own = threadId("own");
    return yield* DesignPictures.DesignPictures.pipe(
      Effect.flatMap((pictures) =>
        pictures.take({
          target: { type: "thread", threadId: own },
          caller: { type: "bot", botId: painter, threadId: own },
          elementId: element.id,
          elements: [element],
          assets: new Set(),
        }),
      ),
      Effect.provide(layer),
    );
  }).pipe(Effect.scoped, Effect.provide(layerWorld(makeWorld())));

const unused: Photograph = () => Effect.die("nothing to photograph");

it.effect("puts the drawing in the page, where no text of it can become markup", () =>
  Effect.gen(function* () {
    let html = "";
    yield* looked((input) => {
      html = input.html;
      return Effect.fail(new HtmlRenderBrowserError({ reason: "stop" }));
    });
    expect(html.match(/<\/?script/g)).toHaveLength(2);
    expect(html).toContain("alert(1)");
  }),
);

it.effect("gives a reason in place of a picture, and never fails", () =>
  Effect.gen(function* () {
    const failing: Photograph = () =>
      Effect.fail(new HtmlRenderBrowserError({ reason: "its script failed" }));
    expect(yield* looked(failing)).toEqual({
      missing: "Headless Chrome could not render the page: its script failed.",
    });
    expect(yield* looked(unused)).toEqual({ missing: "It could not be drawn." });
    expect(yield* looked(unused, {}, false)).toEqual({
      missing: "This server has no built web app to draw with.",
    });
    const unsupported = new PreviewBrowser.PreviewBrowserUnsupportedError({
      platform: "freebsd",
      arch: "x64",
    });
    expect(yield* looked(unused, { executable: Effect.fail(unsupported) })).toEqual({
      missing: unsupported.message,
    });
  }),
);

it.effect("waits neither for an installation nor for a browser that takes long", () =>
  Effect.gen(function* () {
    /** What is given once `time` has gone by in something that never ends. */
    const after = Effect.fnUntraced(function* (
      time: "1 second" | "10 seconds",
      look: (endless: Effect.Effect<never>) => ReturnType<typeof looked>,
    ) {
      const started = yield* Deferred.make<void>();
      const endless = Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never));
      const fiber = yield* Effect.forkChild(look(endless));
      yield* Deferred.await(started);
      yield* TestClock.adjust(time);
      return yield* Fiber.join(fiber);
    });
    expect(yield* after("1 second", (endless) => looked(unused, { executable: endless }))).toEqual({
      missing: "Yunoo is installing the browser that draws it. Look again in a minute.",
    });
    expect(yield* after("10 seconds", (endless) => looked(() => endless))).toEqual({
      missing: "It took more than 10 seconds.",
    });
  }),
);
