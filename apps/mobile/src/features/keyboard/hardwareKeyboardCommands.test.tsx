import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vite-plus/test";

import {
  getRegisteredHardwareKeyboardCommands,
  useHardwareKeyboardCommand,
} from "./hardwareKeyboardCommands";

function Probe(props: { readonly enabled: boolean }) {
  useHardwareKeyboardCommand("thread.jump.1", () => true, props.enabled);
  return null;
}

describe("useHardwareKeyboardCommand", () => {
  it("registers its command only while it is enabled", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.createElement("div"));
    const registered = () => getRegisteredHardwareKeyboardCommands().has("thread.jump.1");

    await act(async () => root.render(<Probe enabled={false} />));
    expect(registered()).toBe(false);
    await act(async () => root.render(<Probe enabled />));
    expect(registered()).toBe(true);
    await act(async () => root.render(<Probe enabled={false} />));
    expect(registered()).toBe(false);
    await act(async () => root.unmount());
  });
});
