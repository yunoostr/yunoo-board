import { type Bot, type BotId, BotStorageError, type EnvironmentId } from "@yunoo/contracts";
import { botLookOf, botPictureOf } from "@yunoo/shared/botLook";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";

const setPicture = vi.hoisted(() => vi.fn());
const team = vi.hoisted(() => ({ entries: new Array<{ environmentId: string; bot: Bot }>() }));
const MAC = "mac" as EnvironmentId;
const allowed = Atom.make(true);
const refused = Atom.make(false);

vi.mock(import("~/state/bots"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    botEnvironment: {
      ...original.botEnvironment,
      setPicture: {
        ...original.botEnvironment.setPicture,
        permissionAtom: (environmentId) => (environmentId === MAC ? allowed : refused),
      },
    },
    useEnvironmentBots: () => ({ entries: team.entries as never, loaded: true, answered: [MAC] }),
  };
});

vi.mock(import("~/state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: () => setPicture as never,
}));

import { EditLookButton } from "./EditLookButton";

const bot = (name: string, picture: Bot["picture"]): Bot => ({
  id: name.toLowerCase() as BotId,
  name,
  role: "English lessons",
  picture,
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-29T10:00:00.000Z",
  updatedAt: "2026-12-29T10:00:00.000Z",
});
const zoe = bot("Zoé", { kind: "yunoo", color: "#e5534b", accessory: "beret" });
const otto = bot("Otto", botPictureOf({ color: "#f3cb3e", accessory: "cap" }));
const lila = bot("Lila", { kind: "image", file: "avatar.png" });

const button = (edited: Bot) => <EditLookButton environmentId={MAC} bot={edited} />;

/** Opens the dialog of `edited`, on a server that takes everything. */
const open = async (edited: Bot) => {
  team.entries = [edited, otto].map((entry) => ({ environmentId: MAC, bot: entry }));
  setPicture.mockReset().mockResolvedValue(AsyncResult.success(edited));
  const screen = await render(button(edited));
  await screen.getByRole("button", { name: "Edit" }).click();
  await expect.element(screen.getByRole("dialog")).toBeVisible();
  return screen;
};

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);
const importPng = () =>
  userEvent.upload(
    document.querySelector<HTMLInputElement>('input[type="file"]')!,
    new File([PNG], "zoe.png", { type: "image/png" }),
  );

it("opens on the bot as it is, a bot without a shape on Round, and saves nothing by itself", async () => {
  await using screen = await open(zoe);
  for (const name of ["Round", "Coral", "Beret"]) {
    await expect.element(screen.getByRole("radio", { name, exact: true })).toBeChecked();
  }
  // Its own color is not "already worn"; another bot's is.
  await expect
    .element(screen.getByRole("radio", { name: "Lemon, already worn by Otto" }))
    .toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  await screen.getByRole("radio", { name: "Hand" }).click();
  await screen.getByRole("button", { name: "Cancel" }).click();
  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  expect(setPicture).not.toHaveBeenCalled();
  // What was left is not found again.
  await screen.getByRole("button", { name: "Edit" }).click();
  await expect.element(screen.getByRole("radio", { name: "Round" })).toBeChecked();
});

it("sends the picked parts at once and nothing else of the bot", async () => {
  await using screen = await open(zoe);
  await screen.getByRole("radio", { name: "Hand" }).click();
  await screen.getByRole("radio", { name: "Lemon, already worn by Otto" }).click();
  await screen.getByRole("button", { name: "Save" }).click();
  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  expect(setPicture.mock.calls).toEqual([
    [
      {
        environmentId: MAC,
        input: {
          id: zoe.id,
          picture: {
            kind: "yunoo",
            // The nearest color an older version knows.
            color: "#f08a3c",
            accessory: "beret",
            look: { shape: "hand", color: "#f3cb3e" },
          },
        },
      },
    ],
  ]);
});

it("shows and keeps what another device changes meanwhile", async () => {
  await using screen = await open(zoe);
  await screen.getByRole("radio", { name: "Hand" }).click();
  await screen.rerender(
    button({ ...zoe, picture: botPictureOf({ color: "#8b5cf6", accessory: "cap" }) }),
  );
  await expect.element(screen.getByRole("radio", { name: "Violet", exact: true })).toBeChecked();
  await expect.element(screen.getByRole("radio", { name: "Hand" })).toBeChecked();
  await screen.getByRole("button", { name: "Save" }).click();
  await vi.waitFor(() => expect(setPicture).toHaveBeenCalledTimes(1));
  expect(setPicture.mock.calls[0]![0].input.picture.look).toEqual({ shape: "hand" });
});

it("gives a drawn bot a photo, and keeps the choices when it cannot be saved", async () => {
  await using screen = await open(zoe);
  setPicture
    .mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(new BotStorageError({ id: zoe.id, operation: "write", cause: "Disk full" })),
      ),
    )
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Connection lost"))));
  await screen.getByRole("radio", { name: "Hand" }).click();
  await importPng();
  await expect.element(screen.getByRole("button", { name: "Remove the photo" })).toBeVisible();
  await expect.element(screen.getByRole("radio", { name: "Hand" })).not.toBeChecked();
  const save = screen.getByRole("button", { name: "Save" });
  await save.click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Could not save. Nothing changed.");
  // The server may have saved before the connection dropped: nothing is promised.
  await save.click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Connection lost");
  await expect.element(screen.getByRole("button", { name: "Remove the photo" })).toBeEnabled();
  await save.click();
  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  expect(setPicture.mock.calls.map(([call]) => call.input.picture.kind)).toEqual([
    "image",
    "image",
    "image",
  ]);
});

it("draws a bot that had a photo, with its whole look", async () => {
  await using screen = await open(lila);
  await expect.element(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  await expect.element(screen.getByRole("radio", { name: "Round" })).not.toBeChecked();
  await screen.getByRole("radio", { name: "Flower" }).click();
  await screen.getByRole("button", { name: "Save" }).click();
  await vi.waitFor(() => expect(setPicture).toHaveBeenCalledTimes(1));
  expect(botLookOf(setPicture.mock.calls[0]![0].input.picture)).toEqual({
    shape: "flower",
    color: "#38a8f5",
    accessory: "none",
  });
});

it("stays open and locked while saving, and saves once for two clicks", async () => {
  await using screen = await open(zoe);
  const answer = Promise.withResolvers<AsyncResult.AsyncResult<Bot, Error>>();
  setPicture.mockReturnValue(answer.promise);
  await screen.getByRole("radio", { name: "Hand" }).click();
  await screen.getByRole("button", { name: "Save" }).dblClick();
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("radio", { name: "Drop" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  expect(setPicture).toHaveBeenCalledTimes(1);
  answer.resolve(AsyncResult.success(zoe));
  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
});

it("is not offered to a device that may not change the bot", async () => {
  await using screen = await render(
    <>
      <EditLookButton environmentId={"vps" as EnvironmentId} bot={zoe} />
      <p>Ready</p>
    </>,
  );
  await expect.element(screen.getByText("Ready")).toBeVisible();
  expect(screen.getByRole("button", { name: "Edit" }).elements()).toHaveLength(0);
});
