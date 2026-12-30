import { part, plural, useGT } from "gt-react-native";

import type { ReviewRenderableFile } from "../review/reviewModel";

/** What a screen reader says of a changed file in a list. */
export function useChangedFileLabel() {
  const gt = useGT();
  return (
    values: Pick<ReviewRenderableFile, "path" | "additions" | "deletions">,
    viewed: boolean,
  ) =>
    viewed
      ? gt`View diff for ${{ path: values.path }}, ${plural(
          { additions: values.additions },
          {
            one: part`${{ additions: values.additions }} addition`,
            other: part`${{ additions: values.additions }} additions`,
          },
        )}, ${plural(
          { deletions: values.deletions },
          {
            one: part`${{ deletions: values.deletions }} deletion`,
            other: part`${{ deletions: values.deletions }} deletions`,
          },
        )}, viewed`
      : gt`View diff for ${{ path: values.path }}, ${plural(
          { additions: values.additions },
          {
            one: part`${{ additions: values.additions }} addition`,
            other: part`${{ additions: values.additions }} additions`,
          },
        )}, ${plural(
          { deletions: values.deletions },
          {
            one: part`${{ deletions: values.deletions }} deletion`,
            other: part`${{ deletions: values.deletions }} deletions`,
          },
        )}`;
}
