import { errorDisplayMessage } from "@yunoo/client-runtime/errors";
import { T, useGT } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import type { EnvironmentId } from "@yunoo/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useEffect, useRef, useState } from "react";
import { Linking, Pressable, StyleSheet, View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "../../lib/cn";
import { AppBar } from "../../components/ui/AppBar";
import { Button } from "../../components/ui/Button";
import { AppText as Text, AppTextInput, type AppTextInputProps } from "../../components/ui/AppText";
import {
  buildPairingUrl,
  extractPairingUrlFromQrPayload,
  isTailscaleHost,
  isYunooPairingQrPayload,
  parsePairingUrl,
} from "./pairing";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { SymbolView } from "../../components/ui/AppSymbol";
import {
  autoConnectReport,
  devAutoConnectAttemptAtom,
  pairingLinksAllowed,
} from "./devAutoConnect";
import { linkedEnvironmentPrefillAtom } from "./linkedEnvironmentPrefill";
import { leaveSettingsPage } from "../settings/settings-navigation";
import { workspaceHasColumns } from "../layout/workspace/workspace-selection-store";
import { m } from "../../i18n/messages";
import { TryDemoButton } from "./TryDemoButton";

type ConnectionsNewRouteParams = {
  readonly mode?: string;
  readonly pairingUrl?: string;
  readonly autoConnect?: string;
  readonly focus?: "address";
  readonly routeFor?: EnvironmentId;
  /** A linked machine this app chose to pair with; its details come from app state, never the link. */
  readonly linked?: string;
};

export function ConnectionsNewRouteScreen({
  route,
}: StaticScreenProps<ConnectionsNewRouteParams | undefined>) {
  const params = route.params ?? {};
  // Store builds ignore the prefill so a link can never supply an attacker-chosen host and token.
  const routePairingUrl = pairingLinksAllowed() ? (params.pairingUrl?.trim() ?? "") : "";
  const known = useAtomValue(linkedEnvironmentPrefillAtom);
  const linked = known !== null && known.environmentId === params.linked ? known : null;
  // A new prefill link replaces whatever the form held.
  return (
    <PairingForm
      key={`${routePairingUrl}:${linked?.environmentId ?? ""}`}
      routePairingUrl={routePairingUrl}
      routeFor={params.routeFor ?? linked?.environmentId}
      focusAddress={params.focus === "address"}
      linked={linked}
    />
  );
}

function PairingForm({
  routePairingUrl,
  routeFor,
  focusAddress,
  linked,
}: {
  readonly routePairingUrl: string;
  readonly focusAddress: boolean;
  readonly routeFor: EnvironmentId | undefined;
  readonly linked: { readonly label: string; readonly host: string | null } | null;
}) {
  const gt = useGT();
  const { connectionPairingUrl, onChangeConnectionPairingUrl, onConnectPress } =
    useRemoteConnections();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [initialPairing] = useState(() => parsePairingUrl(routePairingUrl || connectionPairingUrl));
  const [hostInput, setHostInput] = useState(linked?.host ?? initialPairing.host);
  const [codeInput, setCodeInput] = useState(initialPairing.code);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // The user's own edit or submit dismisses the dev auto-connect report.
  const [ownAttempt, setOwnAttempt] = useState(false);
  const autoConnect = autoConnectReport(
    useAtomValue(devAutoConnectAttemptAtom),
    routePairingUrl,
    ownAttempt,
  );
  const connecting = isSubmitting || autoConnect.connecting;
  const pairingConnectionError = submitError ?? autoConnect.error;
  const [cameraPermission] = useCameraPermissions({ request: true });
  const screenFocused = useIsFocused();
  const mountedRef = useRef(true);
  const delayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- records unmount so a pairing that settles after this form is gone does not update or navigate
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (delayTimerRef.current !== null) clearTimeout(delayTimerRef.current);
    };
  }, []);
  const addressInputRef = useRef<TextInputInstance>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- focuses the address field once the sheet has presented, since iOS drops autoFocus during the presentation
  useEffect(() => {
    if (!focusAddress) return;
    const timer = setTimeout(() => addressInputRef.current?.focus(), 400);
    return () => clearTimeout(timer);
  }, [focusAddress]);
  const scanLockedRef = useRef(false);
  const submittingRef = useRef(false);
  const attemptRef = useRef(0);
  // The camera stays parked after a scan, even a failed one, until the user edits a field or taps the frame.
  const [scanComplete, setScanComplete] = useState(false);
  // A scanned yunoo link waits `SCAN_PAIR_DELAY_MS` in plain sight before anything is sent.
  const [scanTarget, setScanTarget] = useState<{
    readonly host: string;
    readonly cancellable: boolean;
  } | null>(null);

  const connectDisabled =
    connecting || hostInput.trim().length === 0 || codeInput.trim().length === 0;

  const cancelScanDelay = () => {
    if (delayTimerRef.current === null) return;
    clearTimeout(delayTimerRef.current);
    delayTimerRef.current = null;
    attemptRef.current += 1;
    scanLockedRef.current = false;
    setScanTarget(null);
  };

  const clearError = () => {
    cancelScanDelay();
    setSubmitError(null);
    setOwnAttempt(true);
    setScanComplete(false);
  };

  const handleHostChange = (value: string) => {
    const pairing = parsePairingUrl(value);
    if (pairing.code) {
      setHostInput(pairing.host);
      setCodeInput(pairing.code);
    } else {
      setHostInput(value);
    }
    clearError();
  };

  const handleCodeChange = (value: string) => {
    setCodeInput(value);
    clearError();
  };

  const handleQrScan = ({ data }: { readonly data: string }) => {
    if (scanLockedRef.current || submittingRef.current) return;
    scanLockedRef.current = true;

    let pairingUrl: string;
    try {
      pairingUrl = extractPairingUrlFromQrPayload(data);
    } catch (error) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Dialog.alert(
        gt`Invalid QR code`,
        error instanceof Error
          ? (errorDisplayMessage(error, m) ?? error.message)
          : gt`Scanned QR code was not recognized.`,
      );
      setTimeout(() => {
        scanLockedRef.current = false;
      }, 600);
      return;
    }

    const { host, code } = parsePairingUrl(pairingUrl);
    setHostInput(host);
    setCodeInput(code);
    setScanComplete(true);
    setSubmitError(null);
    // Only the link the desktop shows, to a Tailscale host, pairs by itself; any other QR just fills the fields.
    if (!isYunooPairingQrPayload(data) || !isTailscaleHost(host)) {
      scanLockedRef.current = false;
      return;
    }
    const attempt = (attemptRef.current += 1);
    setScanTarget({ host: host.replace(/^https?:\/\//, "").replace(/\/$/, ""), cancellable: true });
    delayTimerRef.current = setTimeout(() => {
      delayTimerRef.current = null;
      scanLockedRef.current = false;
      if (attempt !== attemptRef.current || !mountedRef.current) return;
      setScanTarget((target) => (target ? { ...target, cancellable: false } : target));
      void handleSubmit(pairingUrl);
    }, SCAN_PAIR_DELAY_MS);
  };

  const handleSubmit = async (scannedPairingUrl?: string) => {
    if (submittingRef.current) return;
    cancelScanDelay();
    submittingRef.current = true;
    const pairingUrl = scannedPairingUrl ?? buildPairingUrl(hostInput, codeInput);
    setOwnAttempt(true);
    setSubmitError(null);
    setIsSubmitting(true);
    onChangeConnectionPairingUrl(pairingUrl);
    const outcome = await onConnectPress(pairingUrl, routeFor);
    submittingRef.current = false;
    if (!mountedRef.current) return;
    setIsSubmitting(false);
    setScanTarget(null);
    setSubmitError(outcome.error);
    if (!navigation.isFocused()) return;
    void Haptics.notificationAsync(
      outcome.ok
        ? Haptics.NotificationFeedbackType.Success
        : Haptics.NotificationFeedbackType.Error,
    );
    if (outcome.ok) leaveAfterAdding();
  };

  const leaveAfterAdding = () => {
    // Replacing with Home would nest it inside any sheet below; return to the opener.
    if (!navigation.canGoBack()) {
      navigation.dispatch(StackActions.replace("Home"));
    } else {
      // Added from the Settings list, the new environment shows on Environments.
      leaveSettingsPage(navigation, workspaceHasColumns(), "SettingsEnvironments");
    }
  };

  const cameraDenied = cameraPermission?.status === "denied";

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <AppBar
        title={linked ? gt`Connect to ${{ environment: linked.label }}` : gt`Add environment`}
        onClose={() => navigation.goBack()}
        closeAccessibilityLabel={gt`Close`}
      />
      <ScrollView
        nestedScrollEnabled
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: 12,
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
      >
        <View collapsable={false} className="gap-5">
          <PairingScanner
            cameraActive={
              cameraPermission?.granted === true && screenFocused && !scanComplete && !connecting
            }
            denied={cameraDenied}
            target={scanTarget}
            parked={scanComplete}
            onCancel={cancelScanDelay}
            onResume={() => {
              clearError();
              setScanComplete(false);
            }}
            onScan={handleQrScan}
          />
          <Text className="px-2 text-center text-base leading-normal text-foreground-muted">
            {gt`Scan the code from ${{ command: "yunoo pair" }} or desktop Sharing & access settings`}
          </Text>

          <View collapsable={false} className="gap-2">
            <Text className="px-1 text-base font-yunoo-medium text-foreground-muted">
              <T>Or enter the address</T>
            </Text>
            <View
              collapsable={false}
              className={cn(
                "overflow-hidden rounded-[22px] border-continuous border bg-grouped-card",
                pairingConnectionError ? "border-danger-foreground" : "border-transparent",
              )}
            >
              <PairingInputRow
                label={gt`Address`}
                keyboardType="url"
                ref={addressInputRef}
                placeholder="atelier.tail8c2e.ts.net"
                value={hostInput}
                onChangeText={handleHostChange}
              />
              <View className="ml-4 border-t border-border-subtle" />
              <PairingInputRow
                label={gt({ context: "pairing code field" })`Pairing code`}
                placeholder={gt`6 characters`}
                returnKeyType="go"
                value={codeInput}
                onChangeText={handleCodeChange}
                onSubmitEditing={() => {
                  if (!connectDisabled) void handleSubmit();
                }}
              />
            </View>
            {pairingConnectionError || linked ? (
              <Text
                accessibilityRole={pairingConnectionError ? "alert" : undefined}
                accessibilityLiveRegion="polite"
                className={cn(
                  "px-1 text-sm leading-normal",
                  pairingConnectionError ? "text-danger-foreground" : "text-foreground-muted",
                )}
              >
                {pairingConnectionError ??
                  (linked
                    ? gt`Create a pairing code on ${{ environment: linked.label }}, in its Settings → Sharing & access or with \`yunoo auth pairing create\`, and enter it here.`
                    : null)}
              </Text>
            ) : null}
          </View>

          <View
            collapsable={false}
            className="flex-row items-start gap-3 rounded-[22px] border-continuous bg-blue-500/15 p-4"
          >
            <SymbolView name="wifi" size={20} tintColorClassName="accent-blue-500" />
            <Text className="flex-1 text-base leading-normal text-foreground">
              <T>
                Your phone and the machine must be on the same Tailscale network. Away from home, it
                works the same.
              </T>
            </Text>
          </View>

          <Button
            label={
              connecting ? gt({ context: "connection status" })`Connecting` : gt`Add environment`
            }
            loading={connecting}
            disabled={connectDisabled}
            tone="primary"
            fullWidth
            onPress={() => {
              void handleSubmit();
            }}
          />
          {linked === null && routeFor === undefined ? (
            <TryDemoButton variant="button" onAdded={leaveAfterAdding} />
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

const SCAN_PAIR_DELAY_MS = 3000;
const SCAN_FRAME_HEIGHT = 280;
const SCAN_CORNER_SIZE = 56;

const CORNER_CLASS_NAMES = [
  "left-10 top-10 rounded-tl-[28px] border-l-[3px] border-t-[3px]",
  "right-10 top-10 rounded-tr-[28px] border-r-[3px] border-t-[3px]",
  "bottom-10 left-10 rounded-bl-[28px] border-b-[3px] border-l-[3px]",
  "bottom-10 right-10 rounded-br-[28px] border-b-[3px] border-r-[3px]",
] as const;

function PairingScanner(props: {
  readonly cameraActive: boolean;
  readonly denied: boolean;
  readonly target: { readonly host: string; readonly cancellable: boolean } | null;
  readonly parked: boolean;
  readonly onCancel: () => void;
  readonly onResume: () => void;
  readonly onScan: (result: { readonly data: string }) => void;
}) {
  const gt = useGT();
  const resumable = props.parked && !props.denied && props.target === null;
  return (
    <View
      collapsable={false}
      className="items-center justify-center overflow-hidden rounded-[32px] border-continuous bg-grouped-card"
      style={{ height: SCAN_FRAME_HEIGHT }}
    >
      {props.cameraActive ? (
        <CameraView
          active
          accessible
          accessibilityLabel={gt`Camera to scan the pairing QR code. You can also type the address and pairing code below.`}
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={props.onScan}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {props.target !== null ? (
        <View collapsable={false} className="w-full items-center gap-4 px-12">
          <Text
            accessibilityLiveRegion="polite"
            className="text-center text-base leading-normal text-foreground"
          >
            {gt`Connecting to ${{ host: props.target.host }}…`}
          </Text>
          {props.target.cancellable ? (
            <Button label={gt`Cancel`} tone="secondary" fullWidth onPress={props.onCancel} />
          ) : null}
        </View>
      ) : props.denied ? (
        <View collapsable={false} className="w-full items-center gap-4 px-12">
          <Text className="text-center text-base leading-normal text-foreground">
            <T>Yunoo can't access the camera.</T>
          </Text>
          <Button
            label={gt`Open Settings`}
            tone="secondary"
            fullWidth
            onPress={() => void Linking.openSettings()}
          />
        </View>
      ) : (
        <>
          <View pointerEvents="none" className="absolute inset-0">
            {CORNER_CLASS_NAMES.map((className) => (
              <View
                key={className}
                className={cn(
                  "absolute",
                  props.cameraActive ? "border-white" : "border-foreground",
                  className,
                )}
                style={{ height: SCAN_CORNER_SIZE, width: SCAN_CORNER_SIZE }}
              />
            ))}
          </View>
          {props.cameraActive ? null : (
            <SymbolView
              name="qrcode.viewfinder"
              size={64}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
              weight="light"
            />
          )}
          {resumable ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Scan again`}
              accessibilityHint={gt`You can also type the address and pairing code below.`}
              onPress={props.onResume}
              style={StyleSheet.absoluteFill}
            />
          ) : null}
        </>
      )}
    </View>
  );
}

function PairingInputRow({
  label,
  ...inputProps
}: Omit<AppTextInputProps, "accessibilityLabel" | "className"> & {
  readonly label: string;
}) {
  return (
    <View collapsable={false} className="px-4 py-3">
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="text-sm text-foreground-muted"
      >
        {label}
      </Text>
      <AppTextInput
        {...inputProps}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        lineBreakModeIOS="middle"
        className="min-h-8 rounded-none border-0 bg-transparent p-0 text-lg"
      />
    </View>
  );
}
