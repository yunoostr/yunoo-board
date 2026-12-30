import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { YUNOO_HOME } from "../e2e.config.ts";
import { run } from "./shell.ts";
import { makeState, runPromise, test, WEB } from "./yunoo.ts";

const decodeThread = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ threadId: Schema.String })),
);

test(
  "Deleting the last thread removes the working copy chosen with it",
  WEB,
  async ({ yunoo, app, screen }) => {
    const project = await yunoo.project("demo");
    const title = "Worktree thread";
    const git = async (...args: string[]) =>
      (await runPromise(run("git", args, { cwd: project }))).stdout.trim();
    const start = (model: string) =>
      runPromise(
        makeState(YUNOO_HOME).cli([
          "thread",
          "start",
          project,
          "Start",
          "--title",
          title,
          "--worktree",
          "main",
          "--provider",
          "devReplay",
          "--model",
          model,
          "--wait",
          "--json",
        ]),
      );
    const started = await start("default").catch((error: unknown) => {
      if (!String(error).includes("Model default is not advertised by provider devReplay.")) {
        throw error;
      }
      return start("showcase");
    });
    const worktree = (await git("worktree", "list", "--porcelain"))
      .split("\n")
      .filter((line) => line.startsWith("worktree "))[1]
      ?.slice("worktree ".length);
    if (!worktree) throw new Error("The thread has no linked worktree");

    await yunoo.open(decodeThread(started.stdout));
    await screen.getByRole("button", `Thread actions for ${title}`).tap();
    await screen.getByRole("menuitem", "Delete", { exact: true }).tap();
    const dialog = screen.getByRole("alertdialog");
    await dialog.getByText(`Delete thread "${title}"?`, { exact: false }).waitFor();
    await dialog.getByRole("checkbox", "Also delete the working copy", { exact: false }).tap();
    await dialog.getByRole("button", "Confirm", { exact: true }).tap();

    const worktreeExists = () =>
      runPromise(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(worktree)));
    await expect.poll(worktreeExists).toBe(false);
    await app.screenshot("after-deleting-the-thread-and-its-working-copy");
    const registered = (await git("worktree", "list", "--porcelain"))
      .split("\n")
      .includes(`worktree ${worktree}`);
    expect(registered).toBe(false);
  },
);
