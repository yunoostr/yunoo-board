import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const { Children, harness } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  harness: {
    // The app-wide error slot other features (composer sends, branch refreshes) write to.
    pendingConnectionError: null as string | null,
    connectPress: vi.fn(),
    isFocused: true,
    cameraPermission: null as { granted: boolean; status: string } | null,
    onScan: null as ((result: { data: string }) => void) | null,
    navigation: {
      canGoBack: () => true,
      goBack: vi.fn(),
      dispatch: vi.fn(),
      isFocused: () => harness.isFocused,
    },
    leaveSettingsPage: vi.fn(),
    haptics: vi.fn(async () => {}),
  },
}));

vi.mock("react-native", () => ({
  View: Children,
  Pressable: Children,
  Linking: { openSettings: vi.fn() },
  StyleSheet: { absoluteFill: {} },
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({
  StackActions: { replace: vi.fn() },
  useIsFocused: () => harness.isFocused,
  useNavigation: () => harness.navigation,
  useRoute: () => ({ name: "ConnectionsNew" }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("expo-camera", () => ({
  CameraView: ({ onBarcodeScanned }: { onBarcodeScanned: (result: { data: string }) => void }) => {
    harness.onScan = onBarcodeScanned;
    return <i data-camera />;
  },
  useCameraPermissions: () => [harness.cameraPermission, vi.fn()],
}));
vi.mock("expo-haptics", () => ({
  notificationAsync: harness.haptics,
  NotificationFeedbackType: { Success: "success", Error: "error" },
}));
vi.mock("../../components/ui/ListRow", () => ({ ListRow: () => null }));
vi.mock("./TryDemoButton", () => ({ TryDemoButton: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  AppTextInput: ({
    accessibilityLabel,
    value,
    onChangeText,
  }: {
    accessibilityLabel: string;
    value: string;
    onChangeText: (value: string) => void;
  }) => (
    <input
      aria-label={accessibilityLabel}
      value={value}
      onChange={(event) => onChangeText(event.currentTarget.value)}
    />
  ),
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../settings/settings-navigation", () => ({
  leaveSettingsPage: harness.leaveSettingsPage,
  openSettings: vi.fn(),
}));
vi.mock("../layout/workspace/workspace-selection-store", () => ({
  workspaceHasColumns: () => false,
}));
vi.mock("./devAutoConnect", () => ({
  autoConnectReport: () => ({ connecting: false, error: null }),
  devAutoConnectAttemptAtom: {},
  pairingLinksAllowed: () => __DEV__,
}));
vi.mock("../../state/use-remote-environment-registry", () => ({
  setPendingConnectionError: (message: string | null) => {
    harness.pendingConnectionError = message;
  },
  useRemoteConnections: () => ({
    connectionPairingUrl: "",
    connectedEnvironments: [],
    pairingConnectionError: harness.pendingConnectionError,
    onChangeConnectionPairingUrl: vi.fn(),
    onConnectPress: harness.connectPress,
    onSetEnvironmentEnabled: vi.fn(),
    onRemoveEnvironmentPress: vi.fn(),
  }),
}));

import { ConnectionsNewRouteScreen } from "./ConnectionsNewRouteScreen";

it("splits a pasted pairing link and preserves the code during address edits", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("__DEV__", false);
  harness.pendingConnectionError = null;
  const container = document.createElement("div");
  const root = createRoot(container);

  try {
    act(() => root.render(<ConnectionsNewRouteScreen route={{ params: undefined }} />));
    const address = container.querySelector<HTMLInputElement>('input[aria-label="Address"]')!;
    const code = container.querySelector<HTMLInputElement>('input[aria-label="Pairing code"]')!;
    const enter = (input: HTMLInputElement, value: string) => {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          value,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    enter(code, "manual-code");
    enter(address, "  http://100.82.53.91:3773/pair#token=test-pairing-code\n");
    expect(address.value).toBe("http://100.82.53.91:3773");
    expect(code.value).toBe("test-pairing-code");

    enter(code, "replacement-code");
    for (const value of ["", "100.82.53.92:3773", "http://100.82.53.92:3773/"]) {
      enter(address, value);
      expect(address.value).toBe(value);
      expect(code.value).toBe("replacement-code");
    }
  } finally {
    act(() => root.unmount());
  }
});

it("shows the camera-denied message and keeps the address fields usable", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.cameraPermission = { granted: false, status: "denied" };
  const container = document.createElement("div");
  const root = createRoot(container);

  try {
    act(() => root.render(<ConnectionsNewRouteScreen route={{ params: undefined }} />));
    expect(container.textContent).toContain("Yunoo can't access the camera.");
    expect(container.textContent).toContain("Open Settings");
    expect(container.querySelector('input[aria-label="Address"]')).not.toBeNull();
  } finally {
    harness.cameraPermission = null;
    act(() => root.unmount());
  }
});

it("keeps the add button disabled until the address and the code are filled", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);

  try {
    act(() => root.render(<ConnectionsNewRouteScreen route={{ params: undefined }} />));
    const add = () =>
      [...container.querySelectorAll("button")].find((b) => b.textContent === "Add environment")!;
    const enter = (label: string, value: string) =>
      act(() => {
        const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          value,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    expect(add().disabled).toBe(true);
    enter("Address", "atelier.tail8c2e.ts.net");
    expect(add().disabled).toBe(true);
    enter("Pairing code", "ABC123");
    expect(add().disabled).toBe(false);
  } finally {
    act(() => root.unmount());
  }
});

const yunooQr = (pairingUrl: string) => `yunoo://pair?pairingUrl=${encodeURIComponent(pairingUrl)}`;
const YUNOO_QR = yunooQr("https://atelier.tail8c2e.ts.net/pair#token=ABC123");

function mountScanner() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  harness.cameraPermission = { granted: true, status: "granted" };
  harness.connectPress.mockReset();
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<ConnectionsNewRouteScreen route={{ params: undefined }} />));
  const scan = (data: string) => act(() => harness.onScan!({ data }));
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find((b) => b.textContent === label);
  const unmount = () => {
    harness.cameraPermission = null;
    act(() => root.unmount());
    vi.useRealTimers();
  };
  return { container, scan, wait, button, unmount };
}

it("shows the host with Cancel for 3 seconds before a yunoo QR sends anything", () => {
  const { container, scan, wait, button, unmount } = mountScanner();
  try {
    harness.connectPress.mockReturnValue(new Promise(() => {}));
    scan(YUNOO_QR);
    expect(container.textContent).toContain("Connecting to atelier.tail8c2e.ts.net…");
    expect(button("Cancel")).toBeDefined();
    wait(2900);
    expect(harness.connectPress).not.toHaveBeenCalled();
    wait(200);
    expect(harness.connectPress).toHaveBeenCalledTimes(1);
    expect(harness.connectPress.mock.calls[0]![0]).toContain("atelier.tail8c2e.ts.net");
    expect(button("Cancel")).toBeUndefined();
  } finally {
    unmount();
  }
});

it("sends nothing when Cancel is pressed during the delay", () => {
  const { container, scan, wait, button, unmount } = mountScanner();
  try {
    scan(YUNOO_QR);
    wait(1000);
    act(() => button("Cancel")!.click());
    wait(5000);
    expect(harness.connectPress).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("Connecting to");
  } finally {
    unmount();
  }
});

it("sends once when Add environment is pressed during the delay, even if it fails fast", async () => {
  const { container, scan, wait, button, unmount } = mountScanner();
  try {
    harness.connectPress.mockResolvedValue({ ok: false, error: "Code expired" });
    scan(YUNOO_QR);
    wait(1000);
    await act(async () => button("Add environment")!.click());
    expect(harness.connectPress).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Code expired");
    wait(5000);
    expect(harness.connectPress).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain("Connecting to");
  } finally {
    unmount();
  }
});

it("only fills the fields for a yunoo QR to a host outside Tailscale", () => {
  const { container, scan, wait, unmount } = mountScanner();
  try {
    scan(yunooQr("https://evil.example.com/pair#token=STOLEN"));
    wait(5000);
    expect(harness.connectPress).not.toHaveBeenCalled();
    expect(
      container.querySelector<HTMLInputElement>('input[aria-label="Address"]')!.value,
    ).toContain("evil.example.com");
  } finally {
    unmount();
  }
});

it("only fills the fields for any other QR", () => {
  const { container, scan, wait, unmount } = mountScanner();
  try {
    scan("https://atelier.tail8c2e.ts.net/pair#token=ABC123");
    wait(5000);
    expect(harness.connectPress).not.toHaveBeenCalled();
    expect(
      container.querySelector<HTMLInputElement>('input[aria-label="Address"]')!.value,
    ).toContain("atelier.tail8c2e.ts.net");
    expect(container.querySelector("[data-camera]")).toBeNull();
  } finally {
    unmount();
  }
});

it("sends once for a QR reported twice and not again before the first answer", async () => {
  const { scan, wait, unmount } = mountScanner();
  try {
    let answer: (outcome: { ok: boolean; error: string | null }) => void = () => {};
    harness.connectPress.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const onScan = harness.onScan!;
    act(() => {
      onScan({ data: YUNOO_QR });
      onScan({ data: YUNOO_QR });
    });
    wait(3100);
    expect(harness.connectPress).toHaveBeenCalledTimes(1);
    scan(YUNOO_QR);
    wait(3100);
    expect(harness.connectPress).toHaveBeenCalledTimes(1);
    await act(async () => answer({ ok: false, error: "Code expired" }));
  } finally {
    unmount();
  }
});

it("keeps the camera parked after a failed scan until a field is edited", async () => {
  const { container, scan, wait, unmount } = mountScanner();
  try {
    harness.connectPress.mockResolvedValue({ ok: false, error: "Code expired" });
    scan(YUNOO_QR);
    await act(async () => vi.advanceTimersByTime(3100));
    expect(harness.connectPress).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Code expired");
    expect(container.querySelector("[data-camera]")).toBeNull();
    wait(10000);
    expect(harness.connectPress).toHaveBeenCalledTimes(1);

    const code = container.querySelector<HTMLInputElement>('input[aria-label="Pairing code"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(code, "NEW");
      code.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelector("[data-camera]")).not.toBeNull();
  } finally {
    unmount();
  }
});
