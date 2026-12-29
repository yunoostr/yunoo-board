export interface AppAccountName {
  /** Null when the account has no name. */
  readonly label: string | null;
  /** Its place among the app's accounts, from 1, when the label alone does not tell it apart. */
  readonly number?: number;
}

interface AppAccount {
  readonly id: string;
  readonly label: string | null;
  /** ISO date. */
  readonly connectedAt: string;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** From the oldest to the newest, so that an account added later changes no other's number. */
export const appAccountOrder = (a: AppAccount, b: AppAccount) =>
  compare(a.connectedAt, b.connectedAt) || compare(a.id, b.id);

/**
 * How one account is told apart, everywhere it is named. `siblings` are the accounts of its app
 * the Atelier shows, in any order. Null when the account is not one of them.
 */
export function appAccountName(
  accountId: string,
  siblings: ReadonlyArray<AppAccount>,
): AppAccountName | null {
  const account = siblings.find(({ id }) => id === accountId);
  if (account === undefined) return null;
  const label = account.label || null;
  const alone =
    siblings.length === 1 ||
    (label !== null && siblings.filter((other) => other.label === label).length === 1);
  if (alone) return { label };
  return {
    label,
    number: siblings.filter((other) => appAccountOrder(other, account) < 0).length + 1,
  };
}
