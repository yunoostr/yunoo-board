import {
  resolveThreadDot,
  type ThreadDot as Dot,
  type ThreadDotInput,
  type ThreadDotState,
  threadDotLabel,
} from "@yunoo/client-runtime/state/thread-dot";
import { useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { useResolveClassNames, withUniwind } from "uniwind";

const ThemedSvg = withUniwind(Svg);

const DOT_COLOR: Record<Dot, string> = {
  queued: "accent-thread-dot-idle",
  working: "accent-thread-dot-working",
  review: "accent-thread-dot-review",
  done: "accent-thread-dot-done",
  input: "accent-thread-dot-input",
  failed: "accent-thread-dot-failed",
  stopped: "accent-thread-dot-idle",
  replied: "accent-thread-dot-idle",
};

const ring = <Circle cx={8} cy={8} r={6.2} stroke="currentColor" strokeWidth={1.6} />;

/** A full disc with a mark cut into it. */
function Disc(props: { readonly d: string; readonly strokeWidth?: number; readonly end?: string }) {
  const mark = StyleSheet.flatten(useResolveClassNames("text-thread-dot-mark"))?.color;
  return (
    <>
      <Circle cx={8} cy={8} r={7} fill="currentColor" />
      <Path
        d={props.d}
        stroke={mark}
        strokeWidth={props.strokeWidth ?? 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {props.end === undefined ? null : (
        <Path d={props.end} stroke={mark} strokeWidth={2.1} strokeLinecap="round" />
      )}
    </>
  );
}

/** The web's shapes (`ThreadDot.tsx` there): one per state, so the color never tells two apart. */
const DOT_SHAPE: Record<Dot, ReactNode> = {
  // Eight even dashes, the last one meeting the first.
  queued: (
    <Circle
      cx={8}
      cy={8}
      r={6.2}
      stroke="currentColor"
      strokeWidth={1.6}
      strokeDasharray="2.6 2.27"
      strokeDashoffset={1.3}
    />
  ),
  replied: ring,
  working: (
    <>
      {ring}
      <Path d="M8 4.2a3.8 3.8 0 0 1 0 7.6Z" fill="currentColor" />
    </>
  ),
  review: (
    <>
      {ring}
      <Path d="M8 8V4.2A3.8 3.8 0 1 1 4.2 8Z" fill="currentColor" />
    </>
  ),
  done: <Disc d="m4.9 8.3 2.1 2.1 4.1-4.5" />,
  failed: <Disc d="m5.6 5.6 4.8 4.8m0-4.8-4.8 4.8" />,
  stopped: <Disc d="M4.9 8h6.2" strokeWidth={2} />,
  input: (
    <Disc d="M6 6.2a2 2 0 1 1 3 1.75c-.7.4-1 .75-1 1.35" strokeWidth={1.7} end="M8 11.8h.01" />
  ),
};

/** A thread's state as a dot. It says nothing to a screen reader: its row says the label first. */
export function ThreadDot(props: {
  readonly state: ThreadDotState;
  readonly size: number;
  /** A tracker's own color for the state, over the default. */
  readonly color?: string;
}) {
  const { dot, connection } = props.state;
  return (
    // Keyed by state: react-native-svg keeps a dash pattern once the prop is removed.
    <ThemedSvg
      key={dot}
      width={props.size}
      height={props.size}
      viewBox="0 0 16 16"
      fill="none"
      {...(props.color === undefined ? { colorClassName: DOT_COLOR[dot] } : { color: props.color })}
      opacity={connection === null ? 1 : 0.5}
    >
      {DOT_SHAPE[dot]}
    </ThemedSvg>
  );
}

/** A thread's dot and its name in the language on screen. */
export function useThreadDot(thread: ThreadDotInput): {
  readonly state: ThreadDotState;
  readonly label: string;
} {
  const resolve = useMessages();
  const state = resolveThreadDot(thread);
  return { state, label: threadDotLabel(state, resolve) };
}
