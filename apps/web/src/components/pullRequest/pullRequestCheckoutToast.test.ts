import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { expect, it } from "vite-plus/test";

import { pullRequestCheckoutWarning } from "./pullRequestCheckoutToast";

const terminology = sourceControlClients.get(undefined).changeRequest;
const outside =
  "This pull request may come from outside the repository. If you trust its code, run the setup script from the thread's actions.";

it("says nothing more about a checkout whose setup was not held back", () => {
  const checkout = { isOnPullRequestHead: true, isSetupSkipped: false };
  expect(pullRequestCheckoutWarning(terminology, checkout)).toBeNull();
});

it("says the setup script was not run, and why, with and without a task", () => {
  const checkout = { isOnPullRequestHead: true, isSetupSkipped: true };
  expect(pullRequestCheckoutWarning(terminology, checkout)).toEqual({
    type: "warning",
    title: "Checked out, setup script not run",
    description: outside,
  });
  expect(pullRequestCheckoutWarning(terminology, checkout, true)).toEqual({
    type: "warning",
    title: "Checkout ready, setup script not run",
    description: `The task is in the composer. Read it over, then send. ${outside}`,
  });
});

it("keeps both warnings when the latest commit is not confirmed either", () => {
  const warning = (isSetupSkipped: boolean) =>
    pullRequestCheckoutWarning(terminology, { isOnPullRequestHead: false, isSetupSkipped });
  expect(warning(true)?.title).toBe(warning(false)?.title);
  expect(warning(true)?.description).toBe(
    `${warning(false)?.description} The setup script was not run. ${outside}`,
  );
});
