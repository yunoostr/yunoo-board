import * as Cause from "effect/Cause";

/** Deeper, what an error holds is left out of what a client reads of it anyway. */
const DEEPEST = 12;

type Text = (text: string) => string;

const fieldsOf = (value: object): PropertyDescriptorMap => {
  const fields: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(value);
  // V8 reads an error's stack through an accessor that only answers for that very error.
  if (value instanceof Error && fields["stack"]?.get !== undefined) {
    const { stack } = value;
    fields["stack"] = { value: stack, writable: true, enumerable: false, configurable: true };
  }
  return fields;
};

/** Masks the texts of a value, and gives back the value itself when it holds nothing to withhold. */
const masking = (text: Text) => {
  const seen = new Map<object, unknown>();
  const maskedValue = <Value>(value: Value, depth = 0): Value => {
    if (typeof value === "string") return text(value) as typeof value;
    if (typeof value !== "object" || value === null || depth === DEEPEST) return value;
    // Bytes hold no text as such, and there can be a great many.
    if (ArrayBuffer.isView(value)) return value;
    // An address keeps its parts where no field shows them.
    if (value instanceof URL) {
      const href = text(value.href);
      if (href === value.href) return value;
      return (URL.canParse(href) ? new URL(href) : href) as typeof value;
    }
    if (seen.has(value)) return seen.get(value) as Value;
    // What holds itself is met again before it is done: the copy is what it finds.
    const copy = Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value));
    seen.set(value, copy);
    const masked = withJson(value, maskedObject(value, copy, depth), copy, depth);
    seen.set(value, masked);
    return masked;
  };
  /** `masked`, saying once sent what `value` would without its secrets, wherever it takes it from. */
  const withJson = <Value extends object>(
    value: Value,
    masked: Value,
    copy: Value,
    depth: number,
  ) => {
    if (!("toJSON" in value) || typeof value.toJSON !== "function") return masked;
    let sent: unknown;
    try {
      sent = value.toJSON();
    } catch {
      return masked;
    }
    const clean = maskedValue(sent, depth + 1);
    if (Object.is(clean, sent)) return masked;
    const own = masked === value ? Object.defineProperties(copy, fieldsOf(value)) : masked;
    return Object.defineProperty(own, "toJSON", {
      value: () => clean,
      configurable: true,
      writable: true,
    });
  };
  const maskedObject = <Value extends object>(value: Value, copy: Value, depth: number): Value => {
    if (Array.isArray(value) && Array.isArray(copy)) {
      for (const each of value) copy.push(maskedValue(each, depth + 1));
      return copy.some((each, at) => !Object.is(each, value[at])) ? copy : value;
    }
    const fields = fieldsOf(value);
    let changed = false;
    // By symbol too: an error of Effect keeps all it was made with under one, and prints it.
    for (const key of Reflect.ownKeys(fields)) {
      const field = fields[key];
      if (field === undefined || !("value" in field)) continue;
      const next = maskedValue(field.value, depth + 1);
      if (Object.is(next, field.value)) continue;
      field.value = next;
      changed = true;
    }
    // The same class, so it is still encoded as the error it is.
    return changed ? Object.defineProperties(copy, fields) : value;
  };
  return maskedValue;
};

/** `cause` for whoever called: the same errors, their texts masked. */
export const maskedCause = <E>(text: Text, cause: Cause.Cause<E>): Cause.Cause<E> => {
  const masked = masking(text);
  const reasons = cause.reasons.map((reason) => {
    if (reason._tag === "Fail") {
      const error = masked(reason.error);
      return error === reason.error ? reason : Cause.makeFailReason(error);
    }
    if (reason._tag === "Die") {
      const defect = masked(reason.defect);
      return defect === reason.defect ? reason : Cause.makeDieReason(defect);
    }
    return reason;
  });
  return reasons.some((reason, at) => reason !== cause.reasons[at])
    ? Cause.fromReasons(reasons)
    : cause;
};
