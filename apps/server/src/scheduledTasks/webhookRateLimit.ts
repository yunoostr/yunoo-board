// Tunnel and Tailscale hostnames are public, so a leaked hook URL can be flooded.
export const WEBHOOK_RATE_LIMIT_PER_MINUTE = 60;

export interface RateWindow {
  readonly accepted: ReadonlyArray<{ readonly at: number }>;
  readonly rejectedLogged: boolean;
}

/**
 * `window` once the call that took `reservation` is not to be counted in it. When it was turned
 * down first of a streak and goes on all the same, the next one turned down is the first.
 */
export const giveBackRateSlot = (
  window: RateWindow,
  reservation: { readonly at: number },
  slot: ReturnType<typeof takeRateSlot>[0],
): RateWindow => ({
  accepted: window.accepted.filter((entry) => entry !== reservation),
  rejectedLogged: slot === "first_rejected" ? false : window.rejectedLogged,
});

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
