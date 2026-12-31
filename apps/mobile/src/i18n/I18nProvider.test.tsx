import { RegistryProvider } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import type { DeviceType } from "../lib/device-type";
import type { Preferences } from "../persistence/mobile-preferences";

const device = vi.hoisted(() => ({
  type: "phone" as DeviceType,
  window: { width: 440, height: 956 },
  preferences: undefined as Preferences | undefined,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ className }: { className?: string }) => <div className={className} />,
  useWindowDimensions: () => device.window,
}));
// A catalog that never finishes loading: only the provider's fallback shows.
vi.mock("gt-react-native", () => ({
  GTProvider: ({ fallback }: { fallback: ReactNode }) => fallback,
  getNativeLocales: () => ["en"],
  initializeGT: () => {},
  useLocale: () => "en",
}));
vi.mock("../native/native-layout-metrics", () => ({ useDeviceType: () => device.type }));
vi.mock("../state/preferences", () => ({
  mobilePreferencesAtom: Atom.make(() =>
    device.preferences ? AsyncResult.success(device.preferences) : AsyncResult.initial(),
  ),
}));

import { I18nProvider } from "./I18nProvider";

function background() {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <RegistryProvider>
        <I18nProvider>page</I18nProvider>
      </RegistryProvider>,
    ),
  );
  const { className } = container.firstElementChild!;
  act(() => root.unmount());
  return className;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  device.type = "phone";
  device.window = { width: 440, height: 956 };
  device.preferences = undefined;
});

it("waits in the launch screen's color on a phone, then in the design's own", () => {
  expect(background()).toContain("bg-nd-canvas");
  device.preferences = { newDesignEnabled: true };
  expect(background()).toContain("bg-nd-canvas");
  device.preferences = { newDesignEnabled: false };
  expect(background()).toContain("bg-screen");
});

it.each([
  ["an iPad", "pad", { width: 834, height: 1194 }],
  ["an Android tablet", "phone", { width: 1280, height: 800 }],
] as const)("keeps the current color on %s", (_, type, window) => {
  device.type = type;
  device.window = window;
  expect(background()).toContain("bg-screen");
});
