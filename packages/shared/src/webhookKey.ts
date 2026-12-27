/** What Stripe and Standard Webhooks write before a signing key. */
const PREFIX = /^whsec_/;

/** Shorter, a key can be guessed, or be a word of the calls it is withheld from. */
export const WEBHOOK_KEY_MIN_LENGTH = 16;

/** A signing key without the prefix that says it is one: a text can hold the rest alone. */
export const withoutKeyPrefix = (key: string) => key.trim().replace(PREFIX, "");

/** Asked when a key is saved. One saved before goes on signing. */
export const isWebhookKeyTooShort = (key: string) =>
  withoutKeyPrefix(key).length < WEBHOOK_KEY_MIN_LENGTH;
