import { act, type ReactNode, useState } from "react";
import { createRoot } from "react-dom/client";
import type { FormSheetProps } from "react-native-screens";
import { expect, it, vi } from "vite-plus/test";

import { NdSheet } from "./NdSheet";
import { closeOpenSheets } from "./open-sheets";

const native = vi.hoisted((): { sheet: FormSheetProps | null } => ({ sheet: null }));
const Box = vi.hoisted(() => (props: { readonly children?: ReactNode }) => props.children);

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  ScrollView: Box,
  View: Box,
  useWindowDimensions: () => ({ height: 844 }),
}));
vi.mock("react-native-screens", () => ({
  FormSheet: (props: FormSheetProps) => {
    native.sheet = props;
    return props.children;
  },
}));
vi.mock("react-native-keyboard-controller", () => ({ useKeyboardState: () => 0 }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34 }),
}));
vi.mock("uniwind", () => ({ useResolveClassNames: () => ({}) }));
vi.mock("gt-react-native", () => ({ useGT: () => String }));
vi.mock("./NdHeader", () => ({ NdIconButton: () => null, TITLE_MAX_SCALE: 1.6 }));
vi.mock("./NdText", () => ({ NdText: Box }));

it("tells the owner of a sheet who closed it, and once it is gone", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const calls: string[] = [];
  const root = createRoot(document.createElement("div"));
  const show = (open: boolean) =>
    act(async () =>
      root.render(
        <NdSheet
          open={open}
          onClose={() => calls.push("close")}
          onClosed={() => calls.push("closed")}
        >
          Threads
        </NdSheet>,
      ),
    );
  const leave = (event: "onDismiss" | "onNativeDismiss") =>
    act(async () => Reflect.apply(native.sheet![event]!, undefined, [{ nativeEvent: {} }]));

  await show(true);
  expect(native.sheet).toMatchObject({ isOpen: true, detents: "fitToContents" });
  await leave("onNativeDismiss");
  expect(calls).toEqual(["close", "closed"]);

  calls.length = 0;
  await show(false);
  expect(native.sheet?.isOpen).toBe(false);
  await leave("onDismiss");
  expect(calls).toEqual(["closed"]);
  await act(async () => root.unmount());
});

it("closes an open sheet for a page opened from outside, which then waits for it to be gone", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  function Pages() {
    const [open, setOpen] = useState(true);
    return (
      <NdSheet open={open} onClose={() => setOpen(false)}>
        Pages
      </NdSheet>
    );
  }
  expect(closeOpenSheets()).toBeNull();
  await act(async () => root.render(<Pages />));

  let gone = false;
  await act(async () => {
    void closeOpenSheets()?.then(() => {
      gone = true;
    });
  });
  expect(native.sheet?.isOpen).toBe(false);
  expect(gone).toBe(false);

  await act(async () => Reflect.apply(native.sheet!.onDismiss!, undefined, [{ nativeEvent: {} }]));
  expect(gone).toBe(true);
  expect(closeOpenSheets()).toBeNull();
  await act(async () => root.unmount());
});
