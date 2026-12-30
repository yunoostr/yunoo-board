import { type SkillLibraryEntry, SkillGithubError, type SkillVersion } from "@yunoo/contracts";
import { errorDisplayMessage } from "@yunoo/client-runtime/errors";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";

import { fileVersions } from "@yunoo/client-runtime/atelier/skills";
import { useFormattingLocale } from "../../i18n/formattingLocale";

const isGithubError = Schema.is(SkillGithubError);

/** Why a SKILL.md cannot be used, in a sentence. */
export function useBrokenText() {
  const gt = useGT();
  return (broken: NonNullable<SkillVersion["broken"]>): string =>
    broken === "unreadable"
      ? gt`This SKILL.md cannot be read.`
      : broken === "too-large"
        ? gt`The header of this SKILL.md is too long to read.`
        : gt`The header of this SKILL.md does not parse.`;
}

/** What stands out about a skill in a list; null when nothing does. */
export function useSkillNote() {
  const gt = useGT();
  return (skill: SkillLibraryEntry): string | null => {
    const count = fileVersions(skill.versions).length;
    if (count === 0) return gt`Not on this computer`;
    // A broken version among several shows on the skill's page.
    if (count > 1) return gt`${{ count }} versions`;
    const broken = skill.versions.find((version) => version.broken !== undefined)?.broken;
    return broken === undefined
      ? null
      : broken === "unreadable"
        ? gt`SKILL.md unreadable`
        : broken === "too-large"
          ? gt`SKILL.md header too long`
          : gt`SKILL.md header unreadable`;
  };
}

/** What went wrong with GitHub, in the user's language, a retry time in local time. */
export function useGithubProblem() {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  return <A, E>(result: Extract<AtomCommandResult<A, E>, { readonly _tag: "Failure" }>): string => {
    const failure = squashAtomCommandFailure(result);
    if (!isGithubError(failure)) {
      return errorDisplayMessage(failure, m) ?? gt`Something went wrong.`;
    }
    switch (failure.reason) {
      case "invalid-address":
        return gt`Paste the address of a GitHub repository, like owner/repo or its link.`;
      case "not-found":
        return gt`This repository is private or does not exist. Yunoo only reads public repositories.`;
      case "rate-limited":
        return failure.retryAt === undefined
          ? gt`GitHub limits reading without an account. Try again in an hour.`
          : gt`GitHub limits reading without an account. Try again after ${{ time: new Date(failure.retryAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }) }}.`;
      case "too-large":
        return gt`This repository or skill is too large to read here.`;
      case "no-skill":
        return gt`There is no SKILL.md in this repository or folder.`;
      case "unsafe-path": {
        const file = failure.file ?? "";
        switch (failure.why) {
          case "link":
            return gt`${{ file }} is a link, which Yunoo never follows. Nothing was installed.`;
          case "hidden":
            return gt`${{ file }} is a hidden file, which a skill cannot hold. Nothing was installed.`;
          case "windows-name":
            return gt`${{ file }} has a name Windows refuses. Nothing was installed.`;
          case "normalized":
            return gt`${{ file }} has the same name as another file once its letters are written the same way. Nothing was installed.`;
          case "case":
            return gt`${{ file }} differs from another file only by its capitals, which is one file on macOS and Windows. Nothing was installed.`;
          case "encoding":
            return gt`The name of ${{ file }} is not readable text. Nothing was installed.`;
          default:
            return gt`${{ file }} leaves the skill folder. Nothing was installed.`;
        }
      }
      case "network":
        return gt`GitHub could not be reached. Check the connection and try again.`;
      case "expired":
        return gt`This reading is too old. Read the repository again.`;
      case "exists":
        return gt`A skill with this name is already in the library.`;
      case "changed-here":
        return gt`This skill changed here since you read the update. Nothing was replaced.`;
      case "renamed":
        return gt`The new version has another name. Nothing was replaced.`;
      case "no-backup":
        return gt`The copy of the version before is gone. Nothing was changed.`;
      case "header-too-large":
        return gt`This SKILL.md's header is too long to read. Nothing was installed.`;
    }
  };
}
