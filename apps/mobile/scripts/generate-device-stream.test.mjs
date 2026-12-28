import { JSDOM } from "jsdom";
import { describe, expect, it } from "vite-plus/test";

import {
  previewStreamDocument,
  previewStreamMessage,
} from "../src/features/browser/preview-stream-document";
import { deviceStreamDocument } from "../src/features/devices/device-stream-document";
import { buildStreamScript } from "./generate-device-stream.mts";

/** Loads a WebView document as the app does and returns what it posts while it starts. */
function openDocument(html) {
  const posted = [];
  const { window } = new JSDOM(html, {
    runScripts: "dangerously",
    beforeParse: (view) => {
      Object.assign(view, {
        ReactNativeWebView: { postMessage: (message) => posted.push(message) },
        ResizeObserver: class {
          observe() {}
          disconnect() {}
        },
        WebSocket: class {
          addEventListener() {}
          close() {}
        },
        fetch: () => new Promise(() => {}),
      });
    },
  });
  return { window, posted };
}

const access = {
  httpBase: "http://environment.test/api",
  wsBase: "ws://environment.test/api",
  query: {},
  credentials: false,
};

const previewConfiguration = JSON.stringify({
  access,
  threadId: "thread",
  tabId: "tab",
  interactive: true,
  background: "#ffffff",
  labels: {
    page: "Browser page",
    pageInput: "Browser page input",
    pictureInPictureNotReady: "Not ready",
    pictureInPictureUnavailable: "Unavailable",
  },
});

const messages = (posted) => posted.map(previewStreamMessage);

describe("generated WebView stream scripts", () => {
  it("start the browser viewer from the document the app loads", async () => {
    const script = await buildStreamScript("Preview");
    const { window, posted } = openDocument(previewStreamDocument(previewConfiguration, script));
    expect(messages(posted)[0]).toEqual({ type: "status", status: "connecting" });
    expect(window.document.querySelector("canvas")?.getAttribute("aria-label")).toBe(
      "Browser page",
    );
    // The app reaches the running viewer through this global.
    expect(window.eval("Object.keys(window.YunooPreviewStream).sort().join()")).toBe(
      "command,pictureInPicture,start,stop",
    );
    window.close();
  });

  it("start the device viewer from the document the app loads", async () => {
    const script = await buildStreamScript("Device");
    const { window, posted } = openDocument(
      deviceStreamDocument(
        JSON.stringify({ access, platform: "ios", deviceId: "device", colors: {}, labels: {} }),
        script,
        "stopped",
      ),
    );
    expect(posted.join()).not.toContain("stopped");
    expect(window.eval("typeof window.YunooDeviceStream.command")).toBe("function");
    window.close();
  });
});

describe("browser viewer document failures", () => {
  it("reports a viewer that cannot start as fatal, with its reason", () => {
    const { window, posted } = openDocument(previewStreamDocument(previewConfiguration, ""));
    expect(messages(posted)).toEqual([
      {
        type: "failure",
        fatal: true,
        reason: "ReferenceError: YunooPreviewStream is not defined",
      },
    ]);
    window.close();
  });

  it("reports an error in a running viewer without ending it", () => {
    const { window, posted } = openDocument(
      previewStreamDocument(previewConfiguration, "var YunooPreviewStream={start(){}};"),
    );
    window.dispatchEvent(
      new window.ErrorEvent("error", { error: new window.TypeError("frame lost") }),
    );
    window.dispatchEvent(
      Object.assign(new window.Event("unhandledrejection"), { reason: new Error("play refused") }),
    );
    expect(messages(posted)).toEqual([
      { type: "failure", fatal: false, reason: "TypeError: frame lost" },
      { type: "failure", fatal: false, reason: "Error: play refused" },
    ]);
    window.close();
  });
});
