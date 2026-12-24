// Tunnel and Tailscale hostnames are public, so a leaked hook URL can be flooded.
export const WEBHOOK_RATE_LIMIT_PER_MINUTE = 60;

export interface RateWindow {
  readonly accepted: ReadonlyArray<{ readonly at: number }>;
  readonly rejectedLogged: boolean;
}

/** A place in a sliding minute, and the window after it. Only a streak's first refusal is told apart. */
export function takeRateSlot(
  window: RateWindow | undefined,
  nowMs: number,
  reservation: { readonly at: number } = { at: nowMs },
): readonly ["allowed" | "first_rejected" | "rejected", RateWindow] {
  const recent = (window?.accepted ?? []).filter((entry) => nowMs - entry.at < 60_000);
  if (recent.length >= WEBHOOK_RATE_LIMIT_PER_MINUTE) {
    return [
      window?.rejectedLogged === true ? "rejected" : "first_rejected",
      { accepted: recent, rejectedLogged: true },
    ];
  }
  return ["allowed", { accepted: [...recent, reservation], rejectedLogged: false }];
}
