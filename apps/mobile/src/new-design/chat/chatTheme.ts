import type { MobileThemeVariables } from "../../lib/mobileTheme";
import type { NewDesignColors } from "../colors";

/**
 * The colors a conversation gives to the pieces it shares with the tablet layout: a card, a quote,
 * a row of work. They then sit on the one background of the new design, with no line around them.
 */
export function chatThemeVariables(
  theme: MobileThemeVariables,
  nd: NewDesignColors,
): MobileThemeVariables & NewDesignColors {
  const canvas = nd["--color-nd-canvas"];
  const bubble = nd["--color-nd-bubble"];
  const fill = nd["--color-nd-fill"];
  const text = nd["--color-nd-text"];
  const muted = nd["--color-nd-muted"];
  return {
    ...theme,
    ...nd,
    "--color-screen": canvas,
    "--color-thread-canvas": canvas,
    "--color-composer-panel": canvas,
    "--color-composer-surface": bubble,
    "--color-composer-border": bubble,
    "--color-card": bubble,
    "--color-card-alt": bubble,
    "--color-border": fill,
    "--color-border-subtle": fill,
    "--color-separator": fill,
    "--color-foreground": text,
    "--color-foreground-secondary": muted,
    "--color-foreground-muted": muted,
    "--color-icon": text,
    "--color-icon-muted": muted,
    "--color-icon-subtle": muted,
    "--color-placeholder": muted,
    "--color-user-bubble": fill,
    "--color-user-bubble-foreground": nd["--color-nd-fill-text"],
    "--color-user-bubble-foreground-muted": nd["--color-nd-fill-muted"],
    "--color-md-body": text,
    "--color-md-strong": text,
    "--color-md-hr": fill,
    "--color-md-blockquote-border": fill,
    // Code sits inside a bubble: the page shows through it.
    "--color-md-code-bg": canvas,
    "--color-md-user-code-bg": canvas,
    "--color-md-user-fence-bg": canvas,
    "--color-md-user-code-text": text,
  };
}
