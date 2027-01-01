import { JSDOM } from "jsdom";
import { expect, it } from "vite-plus/test";

import {
  commandScript,
  drawingCommands,
  fileCommands,
} from "../src/features/design/design-commands";
import { designDocument } from "../src/features/design/design-document";
import { buildPhoneDesign } from "./generate-design-view.mts";

const element = (id, type, parentId, props = {}) => ({
  id,
  type,
  parentId,
  order: "a0",
  version: 1,
  props: { name: id, ...props },
});
const TRAP = '</script><img src="https://example.com/a.png" onerror="window.trapped=true">';

it("draws in the document the app loads, and takes the texts of a design as texts", async () => {
  const view = await buildPhoneDesign();
  // One import too many brings the whole web app along.
  expect(view.script.length).toBeLessThan(500_000);
  const html = designDocument("nonce", view);
  const posted = [];
  const { window } = new JSDOM(html, {
    runScripts: "dangerously",
    beforeParse: (view) => {
      Object.assign(view, {
        ReactNativeWebView: { postMessage: (message) => posted.push(JSON.parse(message)) },
        ResizeObserver: class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
        TextEncoder,
        TextDecoder,
      });
      const fonts = Object.assign(new view.EventTarget(), {
        load: async () => [],
        [Symbol.iterator]: () => [].values(),
      });
      Object.defineProperty(view.document, "fonts", { value: fonts });
    },
  });
  const heard = async (type) => {
    await expect.poll(() => posted.some((news) => news.type === type)).toBe(true);
    return posted.findLast((news) => news.type === type);
  };
  await heard("started");
  // Nothing but what the app hands over: no address, and no script without the nonce.
  const policy = window.document.querySelector("meta[http-equiv]").content;
  expect(policy).toContain("default-src 'none'");
  expect(policy).not.toMatch(/https?:|unsafe|connect-src|\*/);
  expect(html).not.toMatch(/(?:src|href)=["']https?:/);

  const asset = "a".repeat(64);
  const elements = new Map(
    [
      element("page", "page", null),
      element("screen", "frame", "page", { width: 390, height: 844, name: TRAP }),
      element("text", "text", "screen", { runs: { base: { order: "a0", text: TRAP } } }),
      element("photo", "rectangle", "screen", {
        fills: { base: { order: "a0", kind: "image", fit: "cover", asset } },
      }),
    ].map((each) => [each.id, each]),
  );
  for (const command of drawingCommands(null, elements)) window.eval(commandScript(command));
  expect(await heard("shown")).toMatchObject({
    pageId: "page",
    screens: [{ id: "screen", name: TRAP }],
  });
  await expect.poll(() => posted.findLast((news) => news.type === "wants").assets).toEqual([asset]);
  expect(posted.filter((news) => news.type === "failed")).toEqual([]);
  expect(window.trapped).toBeUndefined();
  expect(window.document.querySelectorAll("img[src^=http]")).toHaveLength(0);
  window.close();
});

it("cuts what is large in parts that the page puts together again", () => {
  const large = element("large", "text", "page", { text: "x".repeat(400_000) });
  const elements = new Map(["a", "b", "c"].map((id) => [id, { ...large, id }]));
  const parts = drawingCommands(null, elements).map((command) => JSON.parse(command));
  expect(parts.map(({ isWhole, isLast }) => [isWhole, isLast])).toEqual([
    [true, false],
    [false, false],
    [false, true],
  ]);
  const changed = { ...large, id: "b", version: 2 };
  const next = new Map([
    ["a", elements.get("a")],
    ["b", changed],
  ]);
  expect(drawingCommands(elements, next).map((command) => JSON.parse(command))).toEqual([
    { type: "drawing", isWhole: false, isLast: true, elements: [changed], deleted: ["c"] },
  ]);
  expect(drawingCommands(next, new Map(next))).toEqual([]);

  const file = Buffer.alloc(1_000_001, 7);
  const sent = fileCommands("a".repeat(64), file.toString("base64")).map((each) =>
    JSON.parse(each),
  );
  expect(sent).toHaveLength(3);
  expect(Buffer.concat(sent.map(({ data }) => Buffer.from(data, "base64")))).toEqual(file);
});
