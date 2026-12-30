import { useNavigate } from "@tanstack/react-router";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { spaceOfNewBot } from "@yunoo/client-runtime/state/open-space";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  BotSkillName,
  type EnvironmentId,
  type SpaceId,
  type YUNOO_COLORS,
  type YunooAccessory,
} from "@yunoo/contracts";
import { botPictureOf, RANDOM_BOT_ACCESSORIES } from "@yunoo/shared/botLook";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { botEnvironment, useBotCreation, useEnvironmentBots } from "~/state/bots";
import { type BotDraft, useBotDraftStore } from "~/state/botDraft";
import { useEnvironmentProviders } from "~/state/environments";
import { useSpaceView } from "~/state/spaces";
import { useAtomCommand } from "~/state/use-atom-command";
import { toastManager } from "../ui/toast";
import { hasBotProviderReady } from "./botAddress.logic";
import { TEAM_LEAD_TEMPLATE } from "./teamLeadTemplate";
import { useFaceChoice } from "./useFaceChoice";

const decodeSkillName = Schema.decodeSync(BotSkillName);

export type TemplateSkill = (typeof TEAM_LEAD_TEMPLATE.skills)[number];

export interface NewBotProps {
  readonly role: string;
  readonly color: (typeof YUNOO_COLORS)[number];
  /** The accessory of the template the page opens on; without one, it is drawn at random. */
  readonly accessory?: YunooAccessory | undefined;
  readonly template?: "team-lead" | undefined;
  /** The environment the page opens on, when the caller knows it. */
  readonly environmentId?: EnvironmentId | null;
}

/** What the page opens on. Nothing of the bot composed before goes into the next one. */
const newDraft = (from: {
  readonly role: string;
  readonly color: BotDraft["color"];
  readonly accessory: BotDraft["accessory"];
  readonly opensWith: NewBotProps["template"];
  readonly opensOn: EnvironmentId | null;
}): BotDraft => ({
  name: from.opensWith === undefined ? "" : TEAM_LEAD_TEMPLATE.name,
  role: from.role,
  shape: "round",
  color: from.color,
  accessory: from.accessory,
  photo: null,
  environmentId: from.opensOn,
  spaceId: null,
  fromLead: from.opensWith !== undefined,
  pickedSkills: {},
  chosenLook: {},
});

/** A bot being composed: its draft, which the sidebar shows too, and what creates it. */
export function useNewBot(props: NewBotProps) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { entries, loaded } = useEnvironmentBots();
  const create = useAtomCommand(botEnvironment.create, { reportFailure: false });
  const setPicture = useAtomCommand(botEnvironment.setPicture, { reportFailure: false });
  const createSkill = useAtomCommand(botEnvironment.createSkill, { reportFailure: false });
  // Drawn once, when the page opens, so the preview shows the accessory the bot is created with.
  const [drawn] = useState(
    () => RANDOM_BOT_ACCESSORIES[Math.floor(Math.random() * RANDOM_BOT_ACCESSORIES.length)]!,
  );
  // What the page opens on: starting from the lead later must not start the draft over.
  const accessory =
    props.accessory ?? (props.template === undefined ? drawn : TEAM_LEAD_TEMPLATE.accessory);
  const spaces = useSpaceView();
  // Read once: opening another space later must not start the draft over.
  const [openServer] = useState(() => spaces.open?.environmentId ?? null);
  const stored = useBotDraftStore((state) => state.draft);
  const setDraft = useBotDraftStore((state) => state.set);
  const { color, role, template: opensWith } = props;
  const opensOn = props.environmentId ?? openServer;
  const draft = stored ?? newDraft({ role, color, accessory, opensWith, opensOn });
  const template = draft.fromLead ? TEAM_LEAD_TEMPLATE : null;
  const { options, environmentId, environmentLabel, showChoice, showEnvironment } = useBotCreation(
    draft.environmentId,
  );
  const providers = useEnvironmentProviders();
  const environmentProviders = environmentId === null ? undefined : providers.get(environmentId);
  const born = spaceOfNewBot(spaces, environmentId, draft.spaceId);
  const [creating, setCreating] = useState(false);
  // Two clicks can arrive before the render that `creating` causes.
  const running = useRef(false);

  const team = entries.flatMap((entry) =>
    entry.environmentId === environmentId ? [entry.bot] : [],
  );
  const change = (part: Partial<BotDraft>) =>
    setDraft({ ...(useBotDraftStore.getState().draft ?? draft), ...part });
  const choice = useFaceChoice({
    look: draft,
    team,
    onChange: ({ photo, ...part }) =>
      change({ ...part, photo, chosenLook: { ...draft.chosenLook, ...part } }),
  });
  const { dropReading, setError } = choice;

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the sidebar's draft row lives only while this page is open
  useEffect(() => {
    setDraft(newDraft({ role, color, accessory, opensWith, opensOn }));
    return () => {
      dropReading();
      setDraft(null);
    };
  }, [role, color, accessory, opensWith, opensOn, setDraft, dropReading]);

  const name = draft.name.trim();
  // What is on screen while the bot is being created is what it is created with.
  const disabled = environmentId === null || creating;

  /** Fills in only what the person has not typed or chosen yet. */
  const startFromLead = () => {
    change({
      fromLead: true,
      name: name === "" ? TEAM_LEAD_TEMPLATE.name : draft.name,
      role: draft.role.trim() === "" ? TEAM_LEAD_TEMPLATE.role : draft.role,
      shape: "round",
      color: TEAM_LEAD_TEMPLATE.color,
      accessory: TEAM_LEAD_TEMPLATE.accessory,
      ...draft.chosenLook,
    });
  };

  const submit = async (skills: {
    /** Skills of the machine, by name. */
    readonly give: ReadonlyArray<string>;
    /** Skills of the template, written for it. */
    readonly write: ReadonlyArray<TemplateSkill>;
  }) => {
    if (environmentId === null || running.current) return;
    running.current = true;
    // A photo still being read is not on screen: the bot is created without it.
    dropReading();
    setCreating(true);
    setError(null);
    const result = await create({
      environmentId,
      input: {
        name: name === "" ? gt`New bot` : name,
        role: draft.role.trim(),
        picture: botPictureOf(draft),
        ...(born === null ? {} : { spaceId: born.space.id }),
        ...(template === null ? {} : { instructions: template.instructions }),
        ...(skills.give.length === 0 ? {} : { skills: skills.give }),
      },
    });
    if (result._tag !== "Success") {
      running.current = false;
      setCreating(false);
      setError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not create.`);
      return;
    }
    // The bot exists now: what cannot be added to it is said on its page, never by creating it again.
    const bot = result.value;
    if (draft.photo !== null) {
      const added = await setPicture({
        environmentId,
        input: { id: bot.id, picture: { kind: "image", dataUrl: draft.photo } },
      });
      if (added._tag !== "Success") {
        toastManager.add({
          type: "error",
          title: gt`${{ bot: bot.name }} was created without its photo`,
          description: thrownErrorMessage(squashAtomCommandFailure(added), m) ?? gt`unknown error`,
        });
      }
    }
    for (const skill of skills.write) {
      const added = await createSkill({
        environmentId,
        input: {
          id: bot.id,
          name: decodeSkillName(skill.name),
          description: skill.description,
        },
      });
      if (added._tag !== "Success") {
        toastManager.add({
          type: "error",
          title: gt`${{ bot: bot.name }} was created without the skill ${{ skill: skill.name }}`,
          description: thrownErrorMessage(squashAtomCommandFailure(added), m) ?? gt`unknown error`,
        });
      }
    }
    await navigate({
      to: "/bots/$environmentId/$botId/profile",
      params: { environmentId, botId: bot.id },
    });
  };

  return {
    team,
    isFirst: entries.length === 0,
    loaded,
    draft,
    name,
    change,
    choice,
    template,
    startFromLead,
    /** The bot gets none of the lead's instructions and skills; what is on screen stays. */
    dropLead: () => change({ fromLead: false }),
    pickSkill: (skill: string, on: boolean) =>
      change({ pickedSkills: { ...draft.pickedSkills, [skill]: on } }),
    options,
    environmentId,
    environmentLabel,
    showChoice,
    showEnvironment,
    lacksProvider: environmentProviders !== undefined && !hasBotProviderReady(environmentProviders),
    /** The space it is born in and the others it could be; null when there is only one. */
    born,
    chooseSpace: (spaceId: SpaceId) => change({ spaceId }),
    creating,
    disabled,
    submit,
  };
}
