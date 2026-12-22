// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Page } from "playwright-core";

// A snapshot from an older build on purpose: the packaged server must migrate it forward, as it
// does for every upgrading user. It holds one project and two threads, nothing else.
const FIXTURE_DB = NodePath.join(import.meta.dirname, "../fixtures/desktop-launch/statev2.sqlite");
const THREAD_TITLE = "Release launch check";
const THREAD_MESSAGE = "The release opens and shows this thread.";

export function seedYunooHome(yunooHome: string): void {
  NodeFS.mkdirSync(NodePath.join(yunooHome, "userdata"), { recursive: true });
  NodeFS.copyFileSync(FIXTURE_DB, NodePath.join(yunooHome, "userdata/statev2.sqlite"));
}

/** Opens the fixture's thread; `onStep` names what it waits for, for the failure message. */
export async function openSeededThread(
  page: Page,
  timeout: number,
  onStep: (step: string) => void,
): Promise<void> {
  // The first-launch welcome dialog covers the sidebar; mark it seen like a returning user.
  onStep("marking the welcome screen as seen");
  await page.waitForLoadState("domcontentloaded", { timeout });
  await page.evaluate(() => localStorage.setItem("yunoo:welcome-seen", "true"));
  await page.reload({ timeout });
  onStep(`finding "${THREAD_TITLE}" in the sidebar`);
  const thread = page.locator("li[data-thread-item]", { hasText: THREAD_TITLE });
  // The sidebar's bots mode, the default, folds the threads without a bot behind one row.
  const folded = page.locator('[data-testid="sidebar-loose-threads"][aria-expanded="false"]');
  await thread.or(folded).first().waitFor({ timeout });
  if (await folded.isVisible()) await folded.click();
  await thread.waitFor({ timeout });
  onStep("opening the thread");
  await thread.click();
  await page.getByText(THREAD_MESSAGE).waitFor({ timeout });
}

// Signing and CI credentials: the app under test must not inherit them, so they never reach the
// app's logs, which the rehearsal uploads as an artifact.
const CREDENTIAL_ENV =
  /^(?:CSC_|APPLE_|AZURE_|ACTIONS_|YUNOO_APPLE_|YUNOO_MACOS_PROVISIONING|GITHUB_TOKEN$|GH_TOKEN$)/;

export function appEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !CREDENTIAL_ENV.test(name)));
}
