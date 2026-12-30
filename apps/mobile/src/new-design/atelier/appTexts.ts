import type { AppsPaused, AtelierApp, YunooApp } from "@yunoo/client-runtime/atelier/apps";
import type { ReadAbility, WriteAbility } from "@yunoo/client-runtime/atelier/appActions";
import {
  type AtomCommandResult,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  AppAccessError,
  type AppAccess,
  type AppAccount,
  AppConnectionError,
  type AppsProblem,
  type Bot,
  type BotId,
} from "@yunoo/contracts";
import { appAccountName, type AppAccountName } from "@yunoo/shared/appAccountName";
import * as Schema from "effect/Schema";
import { part, plural, useGT } from "gt-react-native";

import { useFormattingLocale } from "../../i18n/formattingLocale";

export const isConnectionError = Schema.is(AppConnectionError);
const isAccessError = Schema.is(AppAccessError);

type Failed<A, E> = Extract<AtomCommandResult<A, E>, { readonly _tag: "Failure" }>;

/** What to say when an account could not be connected or disconnected. */
export function useConnectionErrorText() {
  const gt = useGT();
  return <A, E>(result: Failed<A, E>, name: string): string => {
    const failure = squashAtomCommandFailure(result);
    switch (isConnectionError(failure) ? failure.reason : null) {
      case "off":
        return gt`Apps are turned off on this computer.`;
      case "not-connectable":
        return gt`Yunoo cannot connect ${{ name }} yet.`;
      case "codes-needed":
        return gt`${{ name }} connects through your own app: give its codes from a computer.`;
      case "refused-codes":
        return gt`Composio does not accept these codes. Copy them again from your ${{ name }} app, in full.`;
      case "unknown-account":
        return gt`This account was connected again or disconnected in the meantime.`;
      case "no-key":
        return gt`Composio is not connected on this computer.`;
      case "rejected-key":
        return gt`Composio does not accept your key.`;
      case "missing-permission":
        return gt`Your Composio key lacks a permission.`;
      case "limit":
        return gt`Composio’s limit is reached. Try again later.`;
      case "unavailable":
        return gt`Composio does not answer. Try again.`;
      case "storage":
        return gt`Could not save.`;
      case null:
        return isAtomCommandOutcomeUnknown(result)
          ? gt`The connection was cut: check your accounts before trying again.`
          : gt`Something went wrong. Try again.`;
    }
  };
}

/** What to say when what a bot may do with an account could not be changed. */
export function useAccessErrorText() {
  const gt = useGT();
  return <A, E>(result: Failed<A, E>): string => {
    const failure = squashAtomCommandFailure(result);
    switch (isAccessError(failure) ? failure.reason : null) {
      case "off":
        return gt`Apps are turned off on this computer: a bot can only lose access.`;
      case "unknown-account":
        return gt`This account was connected again or disconnected in the meantime: nothing was given.`;
      case "unknown-bot":
        return gt`This bot no longer exists, or its file cannot be read.`;
      case "unavailable":
        return gt`Composio does not answer, so nothing was given. Try again.`;
      case "storage":
        return gt`Could not save.`;
      case null:
        return isAtomCommandOutcomeUnknown(result)
          ? gt`The connection was cut: check what your bots have.`
          : gt`Could not save.`;
    }
  };
}

/** What cutting or restoring every app says when it did not go through. */
export function useRestoreErrorText() {
  const gt = useGT();
  return <A, E>(result: Failed<A, E>): string => {
    const failure = squashAtomCommandFailure(result);
    const reason = isAccessError(failure) ? failure.reason : null;
    return reason === "off"
      ? gt`Apps are turned off on this computer: your apps are still cut.`
      : reason === "storage"
        ? gt`This could not be saved: your apps are still cut. Try again.`
        : isAtomCommandOutcomeUnknown(result)
          ? gt`The connection was lost: check here whether your apps are cut.`
          : gt`Something went wrong. Try again.`;
  };
}

/** An account's name as every page writes it; null for the only account of its app, unnamed. */
export function useAccountText() {
  const gt = useGT();
  const text = ({ label, number }: AppAccountName): string | null =>
    label === null
      ? number === undefined
        ? null
        : gt`Account ${{ number }}`
      : number === undefined
        ? label
        : `${label} (${number})`;
  return (accountId: string, siblings: ReadonlyArray<AppAccount>) => {
    const name = appAccountName(accountId, siblings);
    return name === null ? null : text(name);
  };
}

/** Names in one sentence: all of a few, else the first ones and how many more. */
export function useNamesText() {
  const gt = useGT();
  const list = new Intl.ListFormat(useFormattingLocale(), { type: "conjunction" });
  return {
    list: (names: ReadonlyArray<string>) => list.format(names),
    bots: (names: ReadonlyArray<string>) =>
      names.length <= 4
        ? list.format(names)
        : gt`${{ names: names.slice(0, 2).join(", ") }} and ${{ count: names.length - 2 }} other bots`,
    apps: (names: ReadonlyArray<string>) =>
      names.length <= 4
        ? list.format(names)
        : gt`${{ names: names.slice(0, 3).join(", ") }} and ${{ count: names.length - 3 }} other apps`,
  };
}

/** Which bots lost the use of an account. They keep their right on it. */
export function useWithoutText() {
  const gt = useGT();
  const names = useNamesText();
  return (ids: ReadonlyArray<BotId>, bots: ReadonlyArray<Pick<Bot, "id" | "name">>) => {
    if (ids.length === 0) return gt`No bot uses it.`;
    const nameOf = new Map(bots.map((bot) => [bot.id, bot.name]));
    const known = ids.flatMap((id) => nameOf.get(id) ?? []);
    // Until every one has a name, as while the bots load, how many they are is still true.
    return known.length < ids.length
      ? gt`${plural(
          { count: ids.length },
          {
            one: part`${{ count: ids.length }} bot can no longer use it.`,
            other: part`${{ count: ids.length }} bots can no longer use it.`,
          },
        )}`
      : gt`${plural(
          { count: ids.length },
          {
            one: part`${{ names: names.bots(known) }} can no longer use it.`,
            other: part`${{ names: names.bots(known) }} can no longer use it.`,
          },
        )}`;
  };
}

/** What a bot may do with an app, in a word and in a sentence. */
export function useLevelText(): Record<
  AppAccess,
  { readonly label: string; readonly hint: string }
> {
  const gt = useGT();
  return {
    read: {
      label: gt({ context: "what a bot may do with an app" })`Read`,
      hint: gt`Search and read, without changing anything`,
    },
    write: {
      label: gt({ context: "what a bot may do with an app" })`Read and write`,
      hint: gt`And also create, change, send and delete`,
    },
  };
}

/** What is wrong with the connection of an app, in two words; null when nothing is. */
export function useConnectionText() {
  const gt = useGT();
  return ({ connection }: AtelierApp): string | null => {
    switch (connection?.state) {
      case "expired":
        return gt`Connection expired`;
      case "stopped":
        return gt`Connection stopped`;
      case "unchecked":
        return gt`Connection to check`;
      default:
        return connection?.paused === undefined ? null : gt({ context: "an app" })`Paused`;
    }
  };
}

/** Why the list of apps is not complete; null when the page says something longer, or nothing. */
export function useProblemText() {
  const gt = useGT();
  return (problem: AppsProblem): string => {
    switch (problem) {
      case "no-key":
        return gt`Thousands of apps connect with one Composio key. Add it from a computer.`;
      case "rejected-key":
        return gt`Composio does not accept your key. Change it from a computer.`;
      case "missing-permission":
        return gt`Your Composio key lacks a permission: some of your apps may not show. Change it from a computer.`;
      case "limit":
        return gt`Composio’s limit is reached: this list may be out of date.`;
      case "unavailable":
        return gt`Composio does not answer: this list may be out of date.`;
    }
  };
}

export function usePausedText() {
  const gt = useGT();
  return (why: AppsPaused, apps: string) =>
    why === "plan"
      ? gt`Your Composio plan has no calls left. Paused until it has some again: ${{ apps }}.`
      : gt`Composio no longer accepts your key. Paused until it is put back: ${{ apps }}.`;
}

export function useAbilityLabels(): {
  readonly read: Record<ReadAbility, string>;
  readonly write: Record<WriteAbility, string>;
} {
  const gt = useGT();
  return {
    read: {
      attachments: gt`Open attachments`,
      drafts: gt`Read drafts`,
      labels: gt`See labels`,
      comments: gt`Read comments`,
      events: gt`See events and meetings`,
      channels: gt`See channels`,
      messages: gt`Search and read messages`,
      contacts: gt`Look up contacts`,
      customers: gt`Look up companies and customers`,
      tasks: gt`Read tasks and tickets`,
      projects: gt`See projects and boards`,
      payments: gt`See payments and orders`,
      code: gt`Read code and pull requests`,
      files: gt`Search and read files`,
      pages: gt`Search and read pages and documents`,
      tables: gt`Read tables and records`,
      members: gt`See members and teams`,
      reports: gt`See reports and figures`,
    },
    write: {
      draft: gt`Prepare drafts`,
      send: gt`Reply, send and publish`,
      create: gt`Create and add`,
      change: gt`Change what is there`,
      organize: gt`Sort, move and archive`,
      share: gt`Share and invite`,
      delete: gt`Delete`,
    },
  };
}

/** Linear, GitHub and Jira: Yunoo connects them itself, for every bot alike. */
export function useYunooAbilities() {
  const gt = useGT();
  return (app: YunooApp): Record<AppAccess, ReadonlyArray<string>> =>
    app === "github"
      ? {
          read: [gt`Read pull requests and their checks`, gt`List and read issues`],
          write: [
            gt`Open, change and comment on pull requests`,
            gt`Review and merge pull requests`,
            gt`Create issues and comment on them`,
          ],
        }
      : {
          read: [gt`List and read tickets`, gt`Read comments`],
          write: [gt`Create a ticket`, gt`Comment on a ticket`, gt`Move a ticket to another state`],
        };
}
