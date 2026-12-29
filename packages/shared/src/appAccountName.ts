export interface AppAccountName {
  /** Null when the account has no name. */
  readonly label: string | null;
  /** Its place among the app's accounts, from 1, when the label alone does not tell it apart. */
  readonly number?: number;
}

/**
 * How one account is told apart, everywhere it is named. `siblings` are the accounts of its app
 * the Atelier shows, in its order. Null when the account is not one of them.
 */
export function appAccountName(
  accountId: string,
  siblings: ReadonlyArray<{ readonly id: string; readonly label: string | null }>,
): AppAccountName | null {
  const index = siblings.findIndex(({ id }) => id === accountId);
  const account = siblings[index];
  if (account === undefined) return null;
  const label = account.label || null;
  const alone =
    siblings.length === 1 ||
    (label !== null && siblings.filter((other) => other.label === label).length === 1);
  return alone ? { label } : { label, number: index + 1 };
}
