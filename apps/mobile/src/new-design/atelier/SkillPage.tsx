import { useAtomValue } from "@effect/atom-react";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { fileVersions, skillBody } from "@yunoo/client-runtime/atelier/skills";
import {
  type Bot,
  BotSkillName,
  EnvironmentId,
  type SkillLibraryEntry,
  type SkillVersion,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { useMarkdownPreviewStyles } from "../../features/files/FileMarkdownPreview";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { botEnvironment } from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdText } from "../NdText";
import { RowFormSurface } from "../rows/RowFormSurface";
import { AtelierFrame } from "./AtelierFrame";
import { SkillTile } from "./AtelierMarks";
import { BotAccessRow, Note, PageSubject, SmallButton } from "./AtelierParts";
import { Verbatim } from "./GithubReview";
import { useBrokenText, useGithubProblem } from "./skillTexts";
import { useMachineBots } from "./useAtelier";
import { useGiveSkill } from "./useGiveSkill";

const isSkillName = Schema.is(BotSkillName);

/** Where it came from on GitHub, when there is something to do about it. */
function GithubUpdates(props: {
  readonly environmentId: EnvironmentId;
  readonly name: BotSkillName;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const problemOf = useGithubProblem();
  const { environmentId, name } = props;
  const { data: update, refresh } = useEnvironmentQuery(
    botEnvironment.githubUpdate({ environmentId, input: { name } }),
  );
  const goBack = useAtomCommand(botEnvironment.githubGoBack, { reportFailure: false });
  const mayGoBack = useAtomValue(botEnvironment.githubGoBack.permissionAtom(environmentId));
  const mayInstall = useAtomValue(botEnvironment.githubInstall.permissionAtom(environmentId));
  const [isGoing, setIsGoing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const back = async () => {
    setIsGoing(true);
    setProblem(null);
    // What is there now is backed up first.
    const result = await goBack({ environmentId, input: { name } });
    setIsGoing(false);
    if (result._tag === "Failure") setProblem(problemOf(result));
    refresh();
  };
  return (
    <>
      {update?.replaced === true ? (
        <Note tone="warning">
          {gt`The repository ${{ repository: `${update.owner}/${update.repo}` }} changed owner or was replaced: Yunoo offers no more updates from it.`}
        </Note>
      ) : null}
      {update === null || update.newer === null ? null : (
        <Note
          tone="text"
          action={
            mayInstall ? (
              <SmallButton
                label={gt`See the changes`}
                onPress={() =>
                  navigation.navigate("AtelierGithub", { environmentId, update: name })
                }
              />
            ) : undefined
          }
        >
          {gt`A new version is on GitHub, at commit ${{ commit: update.newer.slice(0, 7) }}.`}
        </Note>
      )}
      {update === null || update.updatedFrom === null ? null : (
        <Note
          action={
            mayGoBack ? (
              <SmallButton
                label={gt`Go back to the version before`}
                loading={isGoing}
                onPress={() => void back()}
              />
            ) : undefined
          }
        >
          {gt`Updated from commit ${{ commit: update.updatedFrom.slice(0, 7) }}.`}
        </Note>
      )}
      {problem === null ? null : <Note tone="error">{problem}</Note>}
    </>
  );
}

/** What the SKILL.md says, as the bots read it. */
function Instructions(props: {
  readonly environmentId: EnvironmentId;
  readonly version: SkillVersion;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const styles = useMarkdownPreviewStyles();
  const { version } = props;
  const { data, error, isPending } = useEnvironmentQuery(
    botEnvironment.skillContent({
      environmentId: props.environmentId,
      input: { path: version.path },
    }),
  );
  if (data === null) {
    return <Note>{error !== null && !isPending ? error : gt`Loading…`}</Note>;
  }
  return (
    <>
      {version.broken !== undefined && data.text === "" ? (
        <Note>{gt`This SKILL.md cannot be read.`}</Note>
      ) : (
        <View style={{ paddingHorizontal: ND.gutter, paddingVertical: 6 }}>
          <SelectableMarkdownText
            markdown={skillBody(data.text)}
            textStyle={styles.nativeTextStyle}
            // Someone else's text can name pictures: none is fetched because the page opened.
            renderImage={({ alt, href }) => (
              <NdText size="secondary" className="text-nd-muted">
                {alt === null || alt === "" ? href : alt}
              </NdText>
            )}
          />
        </View>
      )}
      {data.truncated ? <Note>{gt`The rest of the file is too long to show here.`}</Note> : null}
      {data.files.length === 0 ? null : (
        <>
          <NdSectionTitle>{gt`Files`}</NdSectionTitle>
          {data.files.map((file) => (
            <NdRow key={file} icon="doc.text" title={file} />
          ))}
        </>
      )}
      {data.addedAt === null ? null : (
        <Note>
          {`${gt`Added on`} ${new Date(data.addedAt).toLocaleDateString(locale, { dateStyle: "long" })}`}
        </Note>
      )}
    </>
  );
}

function SkillBody(props: {
  readonly environmentId: EnvironmentId;
  readonly skill: SkillLibraryEntry;
  readonly bots: ReadonlyArray<Bot>;
  readonly botsError: string | null;
}) {
  const gt = useGT();
  const brokenText = useBrokenText();
  const { bots, environmentId, skill } = props;
  const { name } = skill;
  const { error, give, isPending } = useGiveSkill(environmentId, name);
  const mayGive = useAtomValue(botEnvironment.update.permissionAtom(environmentId));
  const [shownPath, setShownPath] = useState<string | null>(null);
  const versions = fileVersions(skill.versions);
  const shown = versions.find(({ path }) => path === shownPath) ?? versions[0];
  const owner = bots.find(({ id }) => id === skill.versions[0]?.botId);
  // The bots' own lists move first; the library follows them.
  const has = (bot: Bot) => bot.id === owner?.id || bot.skills.includes(name);
  const isGone = versions.length === 0;
  const holders = bots.filter(has);
  return (
    <AtelierFrame title={name}>
      <PageSubject
        mark={
          <SkillTile environmentId={environmentId} skill={skill} bots={bots} size={ND.emptyFace} />
        }
        name={name}
        description={skill.description}
      />
      {error === null ? null : <Note tone="error">{error}</Note>}
      {isGone ? (
        <Note
          tone="warning"
          action={
            holders.length === 0 || !mayGive ? undefined : (
              <SmallButton
                label={gt`Take it off its bots`}
                loading={holders.some(({ id }) => isPending(id))}
                onPress={() =>
                  give(
                    holders.map(({ id }) => id),
                    false,
                  )
                }
              />
            )
          }
        >
          {gt`This skill is no longer on this computer. Its bots still have it on.`}
        </Note>
      ) : null}
      {skill.versions.map((version) =>
        version.broken === undefined ? null : (
          <View key={version.path}>
            <Note tone="warning">{brokenText(version.broken)}</Note>
            <Verbatim>{version.path}</Verbatim>
          </View>
        ),
      )}
      {isSkillName(name) ? <GithubUpdates environmentId={environmentId} name={name} /> : null}
      <NdSectionTitle>{gt`Who can use it`}</NdSectionTitle>
      {props.botsError === null ? null : <Note tone="warning">{props.botsError}</Note>}
      {/* A skill that is gone, or written for one bot, is not given to others. */}
      {(isGone || owner !== undefined ? holders : bots).map((bot) => (
        <BotAccessRow
          key={bot.id}
          environmentId={environmentId}
          bot={bot}
          has={has(bot)}
          locked={bot.id === owner?.id ? gt`Written for ${{ name: bot.name }}` : undefined}
          pending={isPending(bot.id)}
          disabled={!mayGive}
          onChange={(on) => give([bot.id], on)}
        />
      ))}
      {bots.length === 0 && props.botsError === null ? (
        <Note>{gt`You have no bot yet.`}</Note>
      ) : null}
      {versions.length < 2 ? null : (
        <>
          <NdSectionTitle>{gt`${{ count: versions.length }} versions`}</NdSectionTitle>
          <Note>{gt`This skill is in several places, with its own text in each. Bring them together from a computer.`}</Note>
          {versions.map((version) => (
            <NdRow
              key={version.path}
              title={version.path}
              selected={version === shown}
              trailing={
                version === shown ? (
                  <NdIcon
                    name="checkmark"
                    size={ND.smallIcon}
                    tintColorClassName="accent-nd-text"
                  />
                ) : undefined
              }
              onPress={() => setShownPath(version.path)}
            />
          ))}
        </>
      )}
      {shown === undefined ? null : (
        <>
          <NdSectionTitle>{gt`What it tells your bots`}</NdSectionTitle>
          <Instructions key={shown.path} environmentId={environmentId} version={shown} />
        </>
      )}
    </AtelierFrame>
  );
}

export type AtelierSkillParams = {
  readonly environmentId: EnvironmentId;
  readonly name: string;
};

function OpenedSkill(props: AtelierSkillParams) {
  const gt = useGT();
  const { environmentId, name } = props;
  const library = useEnvironmentQuery(botEnvironment.skillLibrary({ environmentId, input: {} }));
  const { bots, error, loaded } = useMachineBots(environmentId);
  const skill = library.data?.find((each) => each.name === name);
  if (skill !== undefined && (loaded || error !== null)) {
    return (
      <SkillBody
        environmentId={environmentId}
        skill={skill}
        bots={bots}
        botsError={loaded ? null : error}
      />
    );
  }
  return (
    <AtelierFrame title={name}>
      {library.data !== null && skill === undefined && !library.isPending ? (
        <Note>{gt`No skill is named ${{ name }} on this computer.`}</Note>
      ) : library.data === null && library.error !== null && !library.isPending ? (
        <Note
          tone="warning"
          action={<SmallButton label={gt`Try again`} onPress={library.refresh} />}
        >
          {library.error}
        </Note>
      ) : (
        <Note>{gt`Reading the skills…`}</Note>
      )}
    </AtelierFrame>
  );
}

/** One skill: the bots that have it, and what it tells them. */
export function SkillPage({ route }: StaticScreenProps<AtelierSkillParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const { name } = route.params;
  return (
    <RowFormSurface>
      <View className="flex-1 bg-nd-canvas">
        <OpenedSkill key={`${environmentId} ${name}`} environmentId={environmentId} name={name} />
      </View>
    </RowFormSurface>
  );
}
