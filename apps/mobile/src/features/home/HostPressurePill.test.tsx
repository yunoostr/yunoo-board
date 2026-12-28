import { CALM_HOST_PRESSURE, EnvironmentId, type HostPressure } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const { Children, machine } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  machine: { pressure: null as HostPressure | null },
}));
vi.mock("react-native", () => ({
  Pressable: Children,
  ScrollView: Children,
  View: Children,
  useWindowDimensions: () => ({ height: 800 }),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/Toast", () => ({
  Toast: (props: { message: string; children?: ReactNode }) => (
    <>
      <h1>{props.message}</h1>
      {props.children}
    </>
  ),
}));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => 0 }));
vi.mock("../../state/entities", () => ({
  useQuietThreadShell: () => null,
  useServerConfigs: () =>
    new Map([
      [
        EnvironmentId.make("cups"),
        { environment: { label: "cups", capabilities: {} }, hostPressure: machine.pressure },
      ],
    ]),
}));
vi.mock("../../state/orchestration", () => ({ orchestrationEnvironment: {} }));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: "preferences",
  saveMobilePreferences: "save",
}));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationsAtom: "presentations" },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: string) =>
    atom === "preferences"
      ? AsyncResult.success({})
      : new Map([["cups", { connection: { phase: "connected" } }]]),
}));

import { HostPressurePill } from "./HostPressurePill";

it("says first that a machine cannot save, and what to do", async () => {
  machine.pressure = { ...CALM_HOST_PRESSURE, saving: "severe", disk: "severe" };
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(() =>
    root.render(<HostPressurePill onOpenThread={() => {}} onCollapsedHeightChange={() => {}} />),
  );
  expect(container.querySelector("h1")?.textContent).toBe("cups cannot save");
  expect(container.textContent).toContain("Free up disk space on the machine.");
  await act(() => root.unmount());
});
