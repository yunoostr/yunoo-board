// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - Vitest loads this from its config.
import * as NodePath from "node:path";
import type { Reporter, TestUserConfig } from "vite-plus/test/node";

const root = NodePath.resolve(import.meta.dirname, "../..");

// GitHub reads workflow commands from a step's output; these characters would end the message.
const escape = (value: string) =>
  value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

/** Prints a GitHub warning annotation for each test that failed, then passed on its retry. */
export const retriedTestWarning: Reporter = {
  onTestCaseResult(test) {
    if (!test.diagnostic()?.flaky) return;
    const file = NodePath.relative(root, test.module.moduleId);
    console.log(
      `::warning file=${file},title=Test passed on retry::${escape(`${file} > ${test.fullName}`)} failed, then passed on its retry. Fix it: a second failure fails CI.`,
    );
  },
};

// GitHub Actions retries the server and web browser suites once, for flaky tests not fixed yet. A test that
// fails twice still fails the run. Local runs never retry, so a flaky test shows up there.
export const ciTestRetry = process.env.GITHUB_ACTIONS ? 1 : 0;

// The defaults Vitest picks on GitHub Actions, plus the warning above. Locally, Vitest's own pick.
export const ciTestReporters: Pick<TestUserConfig, "reporters"> = process.env.GITHUB_ACTIONS
  ? { reporters: ["default", "github-actions", retriedTestWarning] }
  : {};
