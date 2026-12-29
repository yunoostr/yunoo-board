import {
  type ComponentProps,
  type ComponentType,
  type ReactNode,
  type SVGProps,
  useEffect,
  useReducer,
  useState,
} from "react";

// `react-native`, `react-native-svg` and `react-native-reanimated` as far as a bouille needs them,
// drawn as an SVG of the page: a module of the app is mocked by this one.

export const View = ({
  style,
  children,
}: {
  readonly style?: Record<string, string | number>;
  readonly children?: ReactNode;
}) => <div style={{ position: "relative", ...style }}>{children}</div>;
export const Pressable = (props: {
  readonly children?: ReactNode;
  readonly onPress?: () => void;
}) => (
  <div data-testid="pressable" onClick={props.onPress}>
    {props.children}
  </div>
);

/** What the phone tells the app; `tellPhone` changes it. */
const phone = { reducedMotion: false, state: "active" };
const phoneListeners = new Map<string, Set<(value: boolean) => void>>();
export const tellPhone = (next: Partial<typeof phone>) => {
  Object.assign(phone, next);
  phoneListeners.get("reduceMotionChanged")?.forEach((tell) => tell(phone.reducedMotion));
  phoneListeners.get("change")?.forEach((tell) => tell(true));
};
const addEventListener = (type: string, listener: (value: boolean) => void) => {
  const listeners = phoneListeners.get(type) ?? new Set();
  phoneListeners.set(type, listeners.add(listener));
  return { remove: () => void listeners.delete(listener) };
};
export const AccessibilityInfo = {
  isReduceMotionEnabled: () => Promise.resolve(phone.reducedMotion),
  addEventListener,
};
export const AppState = {
  get currentState() {
    return phone.state;
  },
  addEventListener,
};

type Transform = string | ReadonlyArray<number>;
export const G = ({
  matrix,
  transform = matrix,
  ...props
}: Omit<SVGProps<SVGGElement>, "transform"> & {
  readonly matrix?: Transform;
  readonly transform?: Transform;
}) => (
  <g
    {...props}
    {...(transform === undefined
      ? {}
      : {
          transform: typeof transform === "string" ? transform : `matrix(${transform.join(" ")})`,
        })}
  />
);
export const Path = (props: SVGProps<SVGPathElement>) => <path {...props} />;
export const Circle = (props: SVGProps<SVGCircleElement>) => <circle {...props} />;
export const Ellipse = (props: SVGProps<SVGEllipseElement>) => <ellipse {...props} />;
export const Rect = (props: SVGProps<SVGRectElement>) => <rect {...props} />;
export const Mask = (props: SVGProps<SVGMaskElement>) => <mask {...props} />;
export const Text = (props: SVGProps<SVGTextElement>) => <text {...props} />;
export const Defs = (props: SVGProps<SVGDefsElement>) => <defs {...props} />;
export const ClipPath = (props: SVGProps<SVGClipPathElement>) => <clipPath {...props} />;
export const Image = ({ href, ...props }: { readonly href: { readonly uri: string } }) => (
  <image {...props} href={href.uri} />
);
const Svg = (props: ComponentProps<"svg">) => <svg {...props} />;

const redraws = new Set<() => void>();
export const useSharedValue = <T,>(initial: T) =>
  useState(() => {
    let value = initial;
    return {
      get: () => value,
      set: (next: T) => {
        value = next;
        redraws.forEach((redraw) => redraw());
      },
    };
  })[0];
// oxlint-disable-next-line yunoo/no-hookless-use-function -- Stands in for a hook.
export const useAnimatedProps = <T,>(props: () => T) => props;
const createAnimatedComponent = <P extends object>(Component: ComponentType<P>) =>
  function AnimatedComponent({
    animatedProps,
    ...props
  }: Partial<P> & { readonly animatedProps: () => Partial<P> }) {
    const [, redraw] = useReducer((count: number) => count + 1, 0);
    // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- stands in for Reanimated, which is outside React
    useEffect(() => {
      redraws.add(redraw);
      return () => void redraws.delete(redraw);
    }, []);
    const all = { ...props, ...animatedProps() };
    return <Component {...(all as P)} />;
  };
export const withTiming = <T,>(value: T) => value;
export const Easing = { bezier: () => 0 };
export const ReduceMotion = { System: "system" };

/** The default export of `react-native-svg` when called, of `react-native-reanimated` otherwise. */
export default Object.assign(Svg, { createAnimatedComponent });
