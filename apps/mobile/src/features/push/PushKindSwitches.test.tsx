import type { PushKind, PushKinds } from "@yunoo/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { PushKindSwitches } from "./PushKindSwitches";

vi.mock("../settings/components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: (props: {
    label: string;
    value: boolean | null;
    disabled?: boolean;
    onValueChange: (value: boolean) => void;
  }) => (
    <button
      aria-label={props.label}
      aria-checked={props.value === true}
      disabled={props.disabled}
      onClick={() => props.onValueChange(props.value !== true)}
    />
  ),
}));

const LABELS: Record<PushKind, string> = {
  decision: "Decisions",
  "pull-request-ready": "Pull requests",
};

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function mount(onChange: (kind: PushKind, on: boolean) => Promise<void>, disabled = false) {
  const container = document.createElement("div");
  const root = createRoot(container);
  const kinds: PushKinds = ["decision", "pull-request-ready"];
  act(() => {
    root.render(
      <PushKindSwitches kinds={kinds} labels={LABELS} disabled={disabled} onChange={onChange} />,
    );
  });
  const button = (label: string) =>
    container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
  return { button, unmount: () => act(() => root.unmount()) };
}

it("disables every switch from the press until the answer, then enables them again", async () => {
  let settle = () => {};
  const onChange = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        settle = resolve;
      }),
  );
  const { button, unmount } = mount(onChange);
  act(() => button("Pull requests").click());
  expect(onChange).toHaveBeenCalledWith("pull-request-ready", false);
  expect(button("Pull requests").disabled).toBe(true);
  expect(button("Decisions").disabled).toBe(true);
  act(() => button("Decisions").click());
  expect(onChange).toHaveBeenCalledTimes(1);
  await act(async () => settle());
  expect(button("Pull requests").disabled).toBe(false);
  expect(button("Decisions").disabled).toBe(false);
  unmount();
});

it("keeps the switches disabled while the page says so", () => {
  const { button, unmount } = mount(async () => {}, true);
  expect(button("Decisions").disabled).toBe(true);
  unmount();
});
