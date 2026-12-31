import { use, useMemo, useState, type ReactNode } from "react";
import { ScopedVariables } from "uniwind";

import { AppearancePreferencesContext } from "../../features/settings/appearance/AppearancePreferencesProvider";
import type { MobileThemeVariables } from "../../lib/mobileTheme";
import { getNewDesignColors, type NewDesignColors } from "../colors";
import { useInFramePage } from "../frame/new-frame-context";
import { RowFormContext, type RowFormParts } from "./row-form-context";
import { RowFormChevron, RowFormLayout, RowFormSection } from "./RowFormParts";

const PARTS: RowFormParts = {
  Section: RowFormSection,
  Layout: RowFormLayout,
  Chevron: RowFormChevron,
};

/** The colors the shared settings pieces are written with, given the new design's values. */
export function rowFormVariables(
  variables: MobileThemeVariables,
  colors: NewDesignColors,
): MobileThemeVariables {
  const canvas = colors["--color-nd-canvas"];
  const bubble = colors["--color-nd-bubble"];
  const fill = colors["--color-nd-fill"];
  const text = colors["--color-nd-text"];
  const muted = colors["--color-nd-muted"];
  const faint = colors["--color-nd-faint"];
  return {
    ...variables,
    // Rows lie on the page itself; what still needs an outline of its own is a soft fill.
    "--color-grouped-card": canvas,
    "--color-card": bubble,
    "--color-input": bubble,
    "--color-input-border": "transparent",
    "--color-border": "transparent",
    "--color-border-subtle": "transparent",
    "--color-separator": "transparent",
    "--color-subtle": bubble,
    "--color-subtle-strong": fill,
    "--color-secondary": fill,
    "--color-secondary-border": "transparent",
    "--color-secondary-foreground": colors["--color-nd-fill-text"],
    "--color-primary": colors["--color-nd-strong"],
    "--color-primary-foreground": colors["--color-nd-strong-text"],
    "--color-primary-text": text,
    "--color-foreground": text,
    "--color-foreground-secondary": muted,
    "--color-foreground-muted": muted,
    "--color-foreground-tertiary": faint,
    "--color-icon": muted,
    "--color-icon-muted": muted,
    "--color-chevron": faint,
    "--color-switch-active-track": colors["--color-nd-positive"],
    "--color-switch-active-thumb": "#ffffff",
    "--color-switch-inactive-track": fill,
    "--color-switch-inactive-thumb": "#ffffff",
  };
}

/** Draws the settings pieces of a page of the frame as rows of the new design. */
export function RowFormSurface(props: { readonly children: ReactNode }) {
  const active = useInFramePage();
  // Once it wraps its page it stays, so a foldable that opens keeps what is typed in there.
  const [wrapped, setWrapped] = useState(active);
  if (active && !wrapped) setWrapped(true);
  const appearance = use(AppearancePreferencesContext);
  const value = useMemo(() => {
    if (!appearance || !active) return appearance;
    const { themeId, themeAppearance, themeVariables } = appearance;
    const colors = getNewDesignColors(themeId, themeAppearance, themeVariables);
    return { ...appearance, themeVariables: rowFormVariables(themeVariables, colors) };
  }, [appearance, active]);
  if (!wrapped || !value) return props.children;
  return (
    <AppearancePreferencesContext value={value}>
      <RowFormContext value={active ? PARTS : null}>
        <ScopedVariables variables={value.themeVariables}>{props.children}</ScopedVariables>
      </RowFormContext>
    </AppearancePreferencesContext>
  );
}
