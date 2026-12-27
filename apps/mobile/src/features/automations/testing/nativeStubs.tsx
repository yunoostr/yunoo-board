import type { ReactNode } from "react";

// What the automation screens draw with, as plain HTML: a module of the app is mocked by this one,
// which has the names of all of them.

export const Platform = { OS: "ios" };
export const View = ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>;
export const ScrollView = View;
export const ScreenScrollView = View;
export const ListSection = (props: { readonly title?: string; readonly children?: ReactNode }) => (
  <section>
    <h2>{props.title}</h2>
    {props.children}
  </section>
);
export const AppText = (props: {
  readonly children?: ReactNode;
  readonly accessibilityRole?: string;
}) => (
  <p {...(props.accessibilityRole === undefined ? {} : { role: props.accessibilityRole })}>
    {props.children}
  </p>
);
export const AppTextInput = (props: {
  readonly accessibilityLabel?: string;
  readonly value?: string;
  readonly onChangeText?: (text: string) => void;
}) => (
  <input
    aria-label={props.accessibilityLabel}
    value={props.value}
    onChange={(event) => props.onChangeText?.(event.target.value)}
  />
);
export const Pressable = (props: {
  readonly accessibilityLabel?: string;
  readonly disabled?: boolean;
  readonly children?: ReactNode;
  readonly onPress?: () => void;
}) => (
  <button aria-label={props.accessibilityLabel} disabled={props.disabled} onClick={props.onPress}>
    {props.children}
  </button>
);
export const Button = (props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) => (
  <button disabled={props.disabled} onClick={props.onPress}>
    {props.label}
  </button>
);
export const Sheet = (props: { readonly title: string; readonly children?: ReactNode }) => (
  <div role="dialog" aria-label={props.title}>
    {props.children}
  </div>
);
export const ListRowLayout = (props: {
  readonly label: string;
  readonly description?: string;
  readonly meta?: ReactNode;
}) => (
  <div>
    <p>{props.label}</p>
    <p>{props.description}</p>
    {props.meta}
  </div>
);
export const AppBar = ({ title }: { readonly title: string }) => <h1>{title}</h1>;
export const Card = View;
const nothing = () => null;
export const AppActivityIndicator = nothing;
export const BotFace = nothing;
export const SymbolView = nothing;
export const StepMark = nothing;
// oxlint-disable-next-line yunoo/no-hookless-use-function -- Stands in for a hook.
export const usePalette = () => ({});
// oxlint-disable-next-line yunoo/no-hookless-use-function -- Stands in for a hook.
export const useResolveClassNames = () => ({});
// oxlint-disable-next-line yunoo/no-hookless-use-function -- Stands in for a hook.
export const useSafeAreaInsets = () => ({ bottom: 0 });
