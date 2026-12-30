import { useNavigate } from "@tanstack/react-router";
import type { Bot, BotId, EnvironmentId, SkillLibraryEntry } from "@yunoo/contracts";
import { T, useGT, useLocale, Var } from "gt-react";
import { LockIcon } from "lucide-react";
import { useState } from "react";

import {
  EditSkill,
  SkillMenu,
  SkillProblems,
  SkillText,
  useSkillDetails,
} from "../../atelier/SkillPage";
import { SkillRow, useCategoryLabels } from "../../atelier/skillPresentation";
import { useAtelierPage } from "../../atelier/useAtelierPage";
import { Switch } from "../../ui/switch";
import { AtelierFrame, AtelierNote, BackToAtelier } from "./AtelierFrame";
import {
  BotSwitchRow,
  DetailColumns,
  DetailHeader,
  DetailSection,
  InfoRow,
  RowFrame,
} from "./DetailParts";
import { SHELF_CATEGORIES } from "./shelfCategories";
import { Shelf, ShelfGrid, SkillTile } from "./Shelf";

const NEAR = 3;

function SkillBots(props: {
  readonly environmentId: EnvironmentId;
  readonly skill: SkillLibraryEntry;
  readonly bots: ReadonlyArray<Bot>;
  readonly details: ReturnType<typeof useSkillDetails>;
}) {
  const gt = useGT();
  const { environmentId, skill } = props;
  const { first, give, has, owner } = props.details;
  // A switch shows the choice at once and keeps it until the bot's own list moves.
  const [pending, setPending] = useState<
    ReadonlyMap<BotId, { readonly on: boolean; readonly list: string }>
  >(new Map());
  const isOn = (bot: Bot) => {
    const kept = pending.get(bot.id);
    return kept !== undefined && kept.list === bot.skills.join("\n")
      ? kept.on
      : has.some((each) => each.id === bot.id);
  };
  const toggle = async (bot: Bot, on: boolean) => {
    setPending((all) => new Map(all).set(bot.id, { on, list: bot.skills.join("\n") }));
    if (await give(bot.id, skill.name, on)) return;
    setPending((all) => new Map([...all].filter(([id]) => id !== bot.id)));
  };
  // A skill written for one bot is that bot's alone until it is shared, and one that is gone can
  // only be taken away.
  const shown = owner !== undefined || first === undefined ? has : props.bots;
  return (
    <DetailSection title={<T>Who can use it</T>}>
      {shown.length === 0 ? (
        <AtelierNote>
          <T>
            No bot has <Var>{skill.name}</Var> yet.
          </T>
        </AtelierNote>
      ) : (
        <RowFrame>
          {shown.map((bot) => (
            <BotSwitchRow key={bot.id} environmentId={environmentId} bot={bot} name={bot.name}>
              {owner?.id === bot.id ? (
                <LockIcon
                  aria-label={gt`Written for ${{ name: bot.name }}`}
                  className="size-4 text-nd-text-muted"
                />
              ) : null}
              <Switch
                aria-label={gt`Give ${{ skill: skill.name }} to ${{ name: bot.name }}`}
                checked={isOn(bot)}
                disabled={owner?.id === bot.id}
                onCheckedChange={(on) => void toggle(bot, on)}
              />
            </BotSwitchRow>
          ))}
        </RowFrame>
      )}
    </DetailSection>
  );
}

function SkillBody(props: {
  readonly environmentId: EnvironmentId;
  readonly skill: SkillLibraryEntry;
  readonly bots: ReadonlyArray<Bot>;
}) {
  const locale = useLocale();
  const categoryLabels = useCategoryLabels();
  const { bots, environmentId, skill } = props;
  const details = useSkillDetails(environmentId, skill, bots);
  const { addedAt, botsById, content, error, first, near, owner, setMenuError, writtenFor } =
    details;
  const files = content.data?.files ?? [];
  return (
    <>
      <DetailHeader
        tile={<SkillTile category={skill.category} large />}
        name={skill.name}
        description={skill.description}
        action={
          <>
            {first === undefined || first.origin === "plugin" ? null : (
              <EditSkill environmentId={environmentId} path={first.path} />
            )}
            <SkillMenu
              skill={skill}
              environmentId={environmentId}
              owner={owner}
              onError={setMenuError}
            />
          </>
        }
      />
      {error === null ? null : (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      )}
      <DetailColumns
        main={
          <>
            <SkillProblems environmentId={environmentId} skill={skill} details={details} />
            <SkillBots environmentId={environmentId} skill={skill} bots={bots} details={details} />
            {first === undefined ? null : (
              <DetailSection title={<T>What it tells your bots</T>}>
                <div className="rounded-nd-panel border border-nd-line px-5 py-4">
                  <SkillText version={first} content={content} />
                </div>
              </DetailSection>
            )}
          </>
        }
        aside={
          <DetailSection title={<T>Info</T>}>
            <RowFrame>
              <InfoRow label={<T>Category</T>}>
                {categoryLabels[skill.category as keyof typeof categoryLabels] ?? skill.category}
              </InfoRow>
              {writtenFor === null ? null : (
                <InfoRow label={<T>Written for</T>}>{writtenFor}</InfoRow>
              )}
              {/* Its place is kept: the date comes with the text of the skill. */}
              {first === undefined || addedAt === null ? null : (
                <InfoRow label={<T>Added on</T>}>
                  {addedAt === undefined
                    ? "…"
                    : new Date(addedAt).toLocaleDateString(locale, { dateStyle: "long" })}
                </InfoRow>
              )}
              {files.length === 0 ? null : (
                <InfoRow label={<T>Files</T>}>
                  <span className="flex flex-col">
                    {files.map((file) => (
                      <span key={file}>{file}</span>
                    ))}
                  </span>
                </InfoRow>
              )}
            </RowFrame>
          </DetailSection>
        }
      />
      {near.length === 0 ? null : (
        <Shelf title={<T>In the same category</T>}>
          <ShelfGrid>
            {near.slice(0, NEAR).map((other) => (
              <SkillRow
                key={other.name}
                skill={other}
                environmentId={environmentId}
                bots={botsById}
              />
            ))}
          </ShelfGrid>
        </Shelf>
      )}
    </>
  );
}

/** One skill in the new design's Atelier. */
export function NewSkillPage(props: { readonly name: string; readonly env: string | undefined }) {
  const navigate = useNavigate();
  const page = useAtelierPage({ env: props.env }, false);
  const { bots, environmentId, library } = page;
  const skill = library.data?.find((entry) => entry.name === props.name);
  return (
    <AtelierFrame
      page={page}
      category={SHELF_CATEGORIES.find((id) => id === skill?.category)}
      onEnvironment={(env) =>
        void navigate({
          to: "/atelier/skills/$name",
          params: { name: props.name },
          search: { env },
          replace: true,
        })
      }
    >
      <BackToAtelier search={environmentId === null ? {} : { env: environmentId }} />
      {environmentId === null ? (
        <AtelierNote>
          <T>No computer is connected.</T>
        </AtelierNote>
      ) : library.data === null ? (
        library.error === null ? (
          <AtelierNote>
            <T>Reading the skills…</T>
          </AtelierNote>
        ) : (
          <p className="text-destructive-foreground">{library.error}</p>
        )
      ) : skill === undefined ? (
        <AtelierNote>
          <T>
            No skill is named <Var>{props.name}</Var> on this computer.
          </T>
        </AtelierNote>
      ) : (
        <SkillBody
          key={`${environmentId} ${skill.name}`}
          environmentId={environmentId}
          skill={skill}
          bots={bots}
        />
      )}
    </AtelierFrame>
  );
}
