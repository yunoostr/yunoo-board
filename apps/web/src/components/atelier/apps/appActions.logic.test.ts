import { expect, it } from "vite-plus/test";

import gmail from "../../../../../server/src/composio/testdata/tools-gmail.json" with { type: "json" };
import { readAbilities, writeAbilities } from "./appActions.logic";

const named = (...names: ReadonlyArray<string>) => names.map((name) => ({ name, title: name }));

it("says what Gmail's actions do", () => {
  const actions = named(...gmail.items.map((tool) => tool.slug));
  const reads = actions.filter(({ name }) => /FETCH|LIST/.test(name));
  const writes = actions.filter(({ name }) => !/FETCH|LIST/.test(name));
  expect(readAbilities(reads, "gmail")).toEqual({ shown: ["messages", "labels"], others: 0 });
  expect(writeAbilities(writes, "gmail")).toEqual({
    shown: ["draft", "send", "delete"],
    others: 0,
  });
});

it("takes the most precise thing an action names, and puts what most of them do first", () => {
  expect(
    readAbilities(
      named("SLACK_GET_MESSAGE_ATTACHMENTS", "SLACK_LIST_CHANNELS", "SLACK_FIND_CHANNELS"),
      "slack",
    ).shown,
  ).toEqual(["channels", "attachments"]);
});

it("never hides that an action deletes", () => {
  const does = (name: string) => writeAbilities(named(name), "app").shown;
  expect(does("APP_DELETE_DRAFT")).toEqual(["delete"]);
  expect(does("APP_DELETE_LABEL")).toEqual(["delete"]);
  expect(does("APP_MOVE_TO_TRASH")).toEqual(["organize", "delete"]);
  expect(does("APP_UPDATE_AND_DELETE_ROWS")).toEqual(["change", "delete"]);
  expect(does("APP_REMOVE_LABEL")).toEqual(["organize"]);
  expect(does("APP_SEND_DRAFT")).toEqual(["send"]);
});

it("counts the actions its words do not cover", () => {
  expect(writeAbilities(named("APP_RUN_JOB", "APP_CREATE_ROW"), "app")).toEqual({
    shown: ["create"],
    others: 1,
  });
  expect(readAbilities(named("APP_GET_PROFILE"), "app")).toEqual({ shown: [], others: 1 });
  // The app's own name is no thing it reads.
  expect(readAbilities(named("GOOGLE_DRIVE_GET_ABOUT"), "google_drive").shown).toEqual([]);
});
