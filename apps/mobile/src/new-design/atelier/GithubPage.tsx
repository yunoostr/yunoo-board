import { useAtomValue } from "@effect/atom-react";
import { type StaticScreenProps, StackActions, useNavigation } from "@react-navigation/native";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { type BotId, BotSkillName, EnvironmentId, type SkillGithubPreview } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";

import { AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { alert } from "../../components/ui/Dialog";
import { botEnvironment } from "../../state/bots";
import { useAtomCommand } from "../../state/use-atom-command";
import { PageFoot } from "../automations/PageFoot";
import { ND } from "../metrics";
import { NdRow, NdSectionTitle } from "../NdRow";
import { RowFormSurface } from "../rows/RowFormSurface";
import { AtelierFrame } from "./AtelierFrame";
import { BotAccessRow, Note, PageSubject, SmallButton } from "./AtelierParts";
import { GithubReview } from "./GithubReview";
import { useGithubProblem } from "./skillTexts";
import { useMachineBots } from "./useAtelier";

export type AtelierGithubParams = {
  readonly environmentId: EnvironmentId;
  /** An installed skill, to review the new version of; a new skill when left out. */
  readonly update?: string;
};

/** Names or folders of the repository, one to pick. */
function Choices(props: {
  readonly question: string;
  readonly items: ReadonlyArray<string>;
  readonly onPick: (item: string) => void;
}) {
  return props.items.length === 0 ? null : (
    <>
      <Note tone="text">{props.question}</Note>
      {props.items.map((item) => (
        <NdRow key={item} title={item} chevron onPress={() => props.onPick(item)} />
      ))}
    </>
  );
}

/**
 * An address, then everything the repository holds at one commit, then which bots get it, none by
 * default. Nothing is installed before the last button.
 */
function InstallNew(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const navigation = useNavigation();
  const problemOf = useGithubProblem();
  const { environmentId } = props;
  const { bots } = useMachineBots(environmentId);
  const read = useAtomCommand(botEnvironment.githubPreview, { reportFailure: false });
  const install = useAtomCommand(botEnvironment.githubInstall, { reportFailure: false });
  const mayInstall = useAtomValue(botEnvironment.githubInstall.permissionAtom(environmentId));
  const [address, setAddress] = useState("");
  const [preview, setPreview] = useState<SkillGithubPreview | null>(null);
  const [chosen, setChosen] = useState<ReadonlyArray<BotId>>([]);
  const [doing, setDoing] = useState<"read" | "install" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const label = gt`The repository's address`;

  const readAddress = async (value: string, ref?: string) => {
    if (value.trim() === "" || doing !== null) return;
    setDoing("read");
    setProblem(null);
    setPreview(null);
    setChosen([]);
    const result = await read({
      environmentId,
      input: { address: value.trim(), ...(ref === undefined ? {} : { ref }) },
    });
    setDoing(null);
    if (result._tag === "Success") setPreview(result.value);
    else setProblem(problemOf(result));
  };
  const installIt = async (skill: SkillGithubPreview) => {
    setDoing("install");
    setProblem(null);
    const result = await install({ environmentId, input: { id: skill.id, botIds: chosen } });
    setDoing(null);
    if (result._tag === "Failure") return setProblem(problemOf(result));
    const { waiting } = result.value;
    if (waiting.length > 0) {
      alert(
        gt`${{ name: skill.name }} is installed`,
        waiting
          .map(({ name }) => gt`${{ name }} waits for your choice about their old settings.`)
          .join("\n"),
      );
    }
    navigation.dispatch(StackActions.replace("AtelierSkill", { environmentId, name: skill.name }));
  };
  const skill =
    preview !== null && preview.candidates.length === 0 && preview.refs.length === 0
      ? preview
      : null;
  return (
    <AtelierFrame
      title={gt`Install a skill from GitHub`}
      foot={
        skill === null ? undefined : (
          <PageFoot>
            <View className="flex-1">
              <Button
                fullWidth
                tone="contrast"
                label={gt`Install ${{ name: skill.name }}`}
                loading={doing === "install"}
                disabled={!mayInstall}
                onPress={() => void installIt(skill)}
              />
            </View>
          </PageFoot>
        )
      }
    >
      <Note>
        {gt`A public repository. You read everything it holds before anything is installed.`}
      </Note>
      <View style={{ gap: 12, paddingHorizontal: ND.bubbleGutter, paddingVertical: 8 }}>
        <AppTextInput
          accessibilityLabel={label}
          // oxlint-disable-next-line yunoo/no-untranslated-copy -- an address, not words
          placeholder="github.com/owner/repo"
          value={address}
          onChangeText={setAddress}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="go"
          onSubmitEditing={() => void readAddress(address)}
        />
        <SmallButton
          label={gt`Read it`}
          loading={doing === "read"}
          disabled={address.trim() === "" || doing !== null}
          onPress={() => void readAddress(address)}
        />
      </View>
      {problem === null ? null : <Note tone="error">{problem}</Note>}
      {preview === null ? null : (
        <>
          <Choices
            question={gt`This address can name more than one branch or tag. Which one?`}
            items={preview.refs}
            onPick={(ref) => void readAddress(address, ref)}
          />
          <Choices
            question={gt`This repository holds several skills. Which one?`}
            items={preview.candidates}
            onPick={(folder) =>
              void readAddress(
                `${preview.owner}/${preview.repo}/tree/${preview.commit}/${folder}`,
              )
            }
          />
        </>
      )}
      {skill === null ? null : (
        <>
          <PageSubject mark={null} name={skill.name} description={skill.description} />
          <GithubReview preview={skill} />
          <Note>
            {gt`Copied as it is from commit ${{ commit: skill.commit.slice(0, 7) }}. An update of the repository changes nothing here without you.`}
          </Note>
          <NdSectionTitle>{gt`Who gets ${{ name: skill.name }}?`}</NdSectionTitle>
          <Note>{gt`No one, unless you choose. You can change this from its page.`}</Note>
          {bots.map((bot) => (
            <BotAccessRow
              key={bot.id}
              environmentId={environmentId}
              bot={bot}
              has={chosen.includes(bot.id)}
              disabled={doing !== null}
              onChange={(has) =>
                setChosen((all) => [
                  ...all.filter((id) => id !== bot.id),
                  ...(has ? [bot.id] : []),
                ])
              }
            />
          ))}
        </>
      )}
    </AtelierFrame>
  );
}

/** What a newer commit changes in an installed skill, read before anything is replaced. */
function ReviewUpdate(props: { readonly environmentId: EnvironmentId; readonly name: string }) {
  const gt = useGT();
  const navigation = useNavigation();
  const problemOf = useGithubProblem();
  const { environmentId, name } = props;
  const readUpdate = useAtomCommand(botEnvironment.githubUpdatePreview, { reportFailure: false });
  const install = useAtomCommand(botEnvironment.githubInstall, { reportFailure: false });
  const mayInstall = useAtomValue(botEnvironment.githubInstall.permissionAtom(environmentId));
  const [preview, setPreview] = useState<SkillGithubPreview | null>(null);
  const [isInstalling, setIsInstalling] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const read = async () => {
    setProblem(null);
    setPreview(null);
    const result = await readUpdate({ environmentId, input: { name: BotSkillName.make(name) } });
    if (result._tag === "Success") setPreview(result.value);
    else setProblem(problemOf(result));
  };
  const readOnce = useEffectEvent(read);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the page opens on what GitHub holds now, which only this command reads
  useEffect(() => {
    void readOnce();
  }, []);
  const installIt = async (skill: SkillGithubPreview) => {
    setIsInstalling(true);
    setProblem(null);
    const result = await install({ environmentId, input: { id: skill.id, botIds: [] } });
    setIsInstalling(false);
    if (result._tag === "Success") return navigation.goBack();
    setProblem(problemOf(result));
    // What was read is not what would be replaced any more.
    const failure = squashAtomCommandFailure(result);
    if (typeof failure === "object" && failure !== null && "reason" in failure) setPreview(null);
  };
  return (
    <AtelierFrame
      title={gt`The new version of ${{ name }}`}
      foot={
        preview === null || preview.renamed !== null ? undefined : (
          <PageFoot>
            <View className="flex-1">
              <Button
                fullWidth
                tone="contrast"
                label={gt`Update`}
                loading={isInstalling}
                disabled={!mayInstall}
                onPress={() => void installIt(preview)}
              />
            </View>
          </PageFoot>
        )
      }
    >
      {problem === null ? null : (
        <Note
          tone="error"
          {...(preview === null
            ? { action: <SmallButton label={gt`Try again`} onPress={() => void read()} /> }
            : {})}
        >
          {problem}
        </Note>
      )}
      {preview === null ? (
        problem === null ? (
          <Note>{gt`Reading…`}</Note>
        ) : null
      ) : (
        <>
          <PageSubject mark={null} name={preview.name} description={preview.description} />
          {preview.renamed === null ? null : (
            <Note tone="warning">
              {gt`This version is named ${{ name: preview.name }}, not ${{ old: preview.renamed }}: Yunoo does not put it in place of ${{ old2: preview.renamed }}.`}
            </Note>
          )}
          <GithubReview preview={preview} />
          <Note>{gt`Yunoo keeps a copy of the old files before it replaces them.`}</Note>
        </>
      )}
    </AtelierFrame>
  );
}

/** A skill read from a public GitHub repository: a new one, or the update of an installed one. */
export function GithubPage({ route }: StaticScreenProps<AtelierGithubParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const { update } = route.params;
  return (
    <RowFormSurface>
      <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1 bg-nd-canvas">
        {update === undefined ? (
          <InstallNew environmentId={environmentId} />
        ) : (
          <ReviewUpdate environmentId={environmentId} name={update} />
        )}
      </KeyboardAvoidingView>
    </RowFormSurface>
  );
}
