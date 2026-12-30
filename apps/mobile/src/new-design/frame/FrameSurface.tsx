import { createContext, use, useMemo, type ReactNode } from "react";
import { ScopedVariables } from "uniwind";

import { AppearancePreferencesContext } from "../../features/settings/appearance/AppearancePreferencesProvider";
import type { MobileThemeVariables } from "../../lib/mobileTheme";
import { getNewDesignColors } from "../colors";
import { FramePageContext } from "./new-frame-context";

type Appearance = NonNullable<React.ContextType<typeof AppearancePreferencesContext>>;

/** The theme's own colors, for a sheet opened from a page of the frame. Null outside it. */
const OuterAppearanceContext = createContext<Appearance | null>(null);

/** The backgrounds today's pages paint, which the frame draws as its single one. */
function singleBackground(variables: MobileThemeVariables, canvas: string) {
  return {
    ...variables,
    "--color-screen": canvas,
    "--color-sheet": canvas,
    "--color-sheet-solid": canvas,
    "--color-header": canvas,
    "--color-drawer": canvas,
    "--color-thread-canvas": canvas,
    "--color-header-border": "transparent",
  };
}

/**
 * Draws today's pages on the new design's background, from the top of the screen to its foot.
 * `active` false draws them as they are, in the same tree: a foldable that opens keeps the page,
 * and what is being typed in it.
 */
export function FrameSurface(props: { readonly active?: boolean; readonly children: ReactNode }) {
  const { active = true } = props;
  const appearance = use(AppearancePreferencesContext);
  const value = useMemo(() => {
    if (!appearance || !active) return appearance;
    const { themeId, themeAppearance, themeVariables } = appearance;
    const canvas = getNewDesignColors(themeId, themeAppearance, themeVariables)[
      "--color-nd-canvas"
    ];
    return { ...appearance, themeVariables: singleBackground(themeVariables, canvas) };
  }, [appearance, active]);
  if (!value) return props.children;
  return (
    <OuterAppearanceContext value={active ? appearance : null}>
      <AppearancePreferencesContext value={value}>
        <FramePageContext value={active}>
          <ScopedVariables variables={value.themeVariables}>{props.children}</ScopedVariables>
        </FramePageContext>
      </AppearancePreferencesContext>
    </OuterAppearanceContext>
  );
}

/** Gives a sheet opened from a page its own colors and header back. Does nothing elsewhere. */
export function OutsideFrameSurface(props: { readonly children: ReactNode }) {
  const appearance = use(OuterAppearanceContext);
  if (!appearance) return props.children;
  return (
    <OuterAppearanceContext value={null}>
      <AppearancePreferencesContext value={appearance}>
        <FramePageContext value={false}>
          <ScopedVariables variables={appearance.themeVariables}>{props.children}</ScopedVariables>
        </FramePageContext>
      </AppearancePreferencesContext>
    </OuterAppearanceContext>
  );
}

/** The frame's background color, for native views that take a color rather than a class. */
export function useFrameCanvas(): string {
  const appearance = use(AppearancePreferencesContext);
  if (!appearance) return "transparent";
  const { themeId, themeAppearance, themeVariables } = appearance;
  return getNewDesignColors(themeId, themeAppearance, themeVariables)["--color-nd-canvas"];
}
