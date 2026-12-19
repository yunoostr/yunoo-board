import * as Schema from "effect/Schema";

export const PushPlatform = Schema.Literals(["ios", "android"]);
export type PushPlatform = typeof PushPlatform.Type;

/** What a phone can be told about: a decision a bot waits on, a pull request ready to merge. */
export const PushKind = Schema.Literals(["decision", "pull-request-ready"]);
export type PushKind = typeof PushKind.Type;

export const PushKinds = Schema.Array(PushKind).check(Schema.isMaxLength(PushKind.literals.length));
export type PushKinds = typeof PushKinds.Type;

/** The language a phone's notifications are written in. */
export const PushLocale = Schema.Literals(["en", "fr"]);
export type PushLocale = typeof PushLocale.Type;

/** A token from Expo's push service, which sends to APNs and FCM. */
export const ExpoPushToken = Schema.String.check(
  Schema.isMaxLength(256),
  Schema.isPattern(/^Expo(?:nent)?PushToken\[[^\]]+\]$/),
).pipe(Schema.brand("ExpoPushToken"));
export type ExpoPushToken = typeof ExpoPushToken.Type;

// Tokens travel as plain strings so a malformed one reaches the server and fails as
// PushTokenInvalidError rather than as a decode defect.
const PushTokenInput = Schema.String.check(Schema.isMaxLength(1024));

export const PushRegisterInput = Schema.Struct({
  token: PushTokenInput,
  platform: PushPlatform,
  locale: PushLocale,
  kinds: PushKinds,
});
export type PushRegisterInput = typeof PushRegisterInput.Type;

export const PushUnregisterInput = Schema.Struct({ token: PushTokenInput });
export type PushUnregisterInput = typeof PushUnregisterInput.Type;

export const PushSetKindsInput = Schema.Struct({ token: PushTokenInput, kinds: PushKinds });
export type PushSetKindsInput = typeof PushSetKindsInput.Type;

export class PushTokenInvalidError extends Schema.TaggedError<PushTokenInvalidError>()(
  "PushTokenInvalidError",
  { length: Schema.Number },
) {
  override get message(): string {
    return "The push token is not an Expo push token.";
  }
}

export class PushStorageError extends Schema.TaggedError<PushStorageError>()("PushStorageError", {
  operation: Schema.Literals(["read", "write"]),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Could not ${this.operation} the phones to notify.`;
  }
}
