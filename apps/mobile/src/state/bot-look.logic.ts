import {
  BOT_COLORS,
  type BotYunooPicture,
  type ExecutionEnvironmentDescriptor,
  YUNOO_ACCESSORIES,
  YUNOO_COLORS,
} from "@yunoo/contracts";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import {
  type BotLook,
  botLookOf,
  type BotLookParts,
  botPictureOf,
  changeBotLook,
  EVERY_BOT_LOOK_PART,
} from "@yunoo/shared/botLook";
import { compareSemverVersions, parseSemver } from "@yunoo/shared/semver";

/** What a server older than the shapes keeps: it drops the rest without a word. */
const OLD_BOT_LOOK_PARTS: BotLookParts = {
  shapes: ["round"],
  colors: YUNOO_COLORS,
  accessories: YUNOO_ACCESSORIES,
};

/** Yunoo 0.8.0 keeps every look, but does not announce it as later versions do. */
const FIRST_VERSION_WITH_LOOKS = "0.8.0";

/** The looks a bot of this environment can keep; every one while the environment is not known. */
export function botLookPartsOf(
  environment: Pick<ExecutionEnvironmentDescriptor, "serverVersion" | "capabilities"> | null,
): BotLookParts {
  if (environment === null || environment.capabilities.botLooks === true) {
    return EVERY_BOT_LOOK_PART;
  }
  const { serverVersion } = environment;
  return parseSemver(serverVersion) !== null &&
    compareSemverVersions(serverVersion, FIRST_VERSION_WITH_LOOKS) >= 0
    ? EVERY_BOT_LOOK_PART
    : OLD_BOT_LOOK_PARTS;
}

/** `look` as an environment that keeps only `parts` will show it. */
export function lookWithin(parts: BotLookParts, look: BotLook): BotLook {
  const nearest = botPictureOf(look);
  return {
    shape: parts.shapes.find((shape) => shape === look.shape) ?? "round",
    color: parts.colors.find((color) => color === look.color) ?? nearest.color,
    accessory:
      parts.accessories.find((accessory) => accessory === look.accessory) ?? nearest.accessory,
  };
}

/** What a bot with a photo is drawn from when a person takes the photo off: no look is kept. */
const PLAIN_LOOK: BotLook = { shape: "round", color: BOT_COLORS[0], accessory: "none" };

/** What a person changes of a bot, over the bot as it is now. */
export interface BotEditDraft {
  readonly name?: string;
  readonly role?: string;
  /** The parts of the look picked so far; null before the first pick, which a photo survives. */
  readonly look: Partial<BotLook> | null;
}

/** What is left to save of a bot; an absent part is as the person wants it. */
export interface BotEdit {
  readonly profile?: { readonly name?: string; readonly role?: string };
  readonly picture?: BotYunooPicture;
}

/** The bot as the screen shows it while it is edited, and what saving it would send. */
export function editedBot(
  bot: Pick<ShownBot, "name" | "role" | "picture">,
  draft: BotEditDraft,
  parts: BotLookParts,
) {
  const { picture } = bot;
  const current = picture.kind === "yunoo" ? botLookOf(picture) : PLAIN_LOOK;
  const look = lookWithin(parts, { ...current, ...draft.look });
  const name = draft.name ?? bot.name;
  const role = draft.role ?? bot.role;
  const profile = {
    ...(name.trim() === "" || name.trim() === bot.name ? {} : { name: name.trim() }),
    ...(role.trim() === bot.role ? {} : { role: role.trim() }),
  };
  const changed: Partial<BotLook> = {
    ...(look.shape === current.shape ? {} : { shape: look.shape }),
    ...(look.color === current.color ? {} : { color: look.color }),
    ...(look.accessory === current.accessory ? {} : { accessory: look.accessory }),
  };
  const next =
    draft.look === null
      ? null
      : picture.kind === "image"
        ? { ...botPictureOf(look), look }
        : Object.keys(changed).length === 0
          ? null
          : changeBotLook(picture, changed);
  const edit: BotEdit = {
    ...(Object.keys(profile).length === 0 ? {} : { profile }),
    ...(next === null ? {} : { picture: next }),
  };
  return {
    name,
    role,
    look,
    /** The photo is still the bot's face. */
    keepsPhoto: picture.kind === "image" && draft.look === null,
    /** Null while the bot is as it was. */
    edit: Object.keys(edit).length === 0 ? null : edit,
  };
}
