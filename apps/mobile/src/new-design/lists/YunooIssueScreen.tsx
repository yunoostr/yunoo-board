import { useAtomValue } from "@effect/atom-react";
import { usePreventRemove } from "@react-navigation/core";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  issueTimeline,
  safePullRequestUrl,
  stopsBotTask,
  YUNOO_ISSUE_STATUSES,
  type EnvironmentYunooIssue,
} from "@yunoo/client-runtime/yunoo-issues";
import {
  EnvironmentId,
  YunooIssueId,
  type YunooIssueActivity,
  type YunooIssueActor,
  type YunooIssueComment,
  type YunooIssueStatus,
  type YunooIssueUpdateInput,
} from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import { KeyboardAvoidingView, KeyboardStickyView } from "react-native-keyboard-controller";

import { BotFace } from "../../components/BotFace";
import { useComposerBottomInset } from "../../components/ComposerSurface";
import { RelativeTime } from "../../components/RelativeTime";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { IssueCommentComposer } from "../../features/issues/IssueCommentComposer";
import { issueCommandError } from "../../features/issues/issuePresentation";
import { PullRequestDescription } from "../../features/pull-requests/PullRequestDescription";
import { PullRequestGlyph } from "../../features/pull-requests/pullRequestGlyphs";
import { PullRequestMarkdown } from "../../features/pull-requests/PullRequestMarkdown";
import { useOpenThread } from "../../features/threads/thread-inspector-navigation";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useEnvironmentBots } from "../../state/bot-directory";
import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironmentYunooIssues, yunooIssueEnvironment } from "../../state/yunooIssues";
import { ND } from "../metrics";
import { NdEmptyState } from "../NdEmptyState";
import { NdPageActions, NdPill } from "../NdPill";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdText } from "../NdText";
import { ChoiceRow } from "./ChoiceRow";
import { ActorRow, IssueTextFields, PriorityRow, usePriorityLabels } from "./issueFields";
import { IssueStatusIcon, useIssueStatusLabels } from "./IssueParts";
import { TypedLabelsRow } from "./TypedLabelsRow";

export type YunooIssueParams = { readonly environmentId: string; readonly issueId: string };

function useActorName(environmentId: EnvironmentId) {
  const gt = useGT();
  const bots = useEnvironmentBots(environmentId);
  return (actor: YunooIssueActor) =>
    actor.type === "owner"
      ? gt({ context: "the person using the app, as the subject of a sentence" })`You`
      : (bots.find((bot) => bot.id === actor.botId)?.name ?? gt`A deleted bot`);
}

function ActivityLine(props: {
  readonly environmentId: EnvironmentId;
  readonly entry: YunooIssueActivity;
}) {
  const gt = useGT();
  const nameOf = useActorName(props.environmentId);
  const statuses = useIssueStatusLabels();
  const priorities = usePriorityLabels();
  const { change, actor, createdAt } = props.entry;
  const name = nameOf(actor);
  const nobody = gt({ context: "no assignees" })`Nobody`;
  const text = (() => {
    switch (change.field) {
      case "status":
        return gt`${{ name }}: ${{ from: statuses[change.from] }} → ${{ to: statuses[change.to] }}`;
      case "priority":
        return gt`${{ name }}: priority ${{ from: priorities[change.from] }} → ${{ to: priorities[change.to] }}`;
      case "assignee":
        return gt`${{ name }}: assigned to ${{ to: change.to === null ? nobody : nameOf(change.to) }}`;
      case "pullRequestUrl":
        return change.to === null
          ? gt`${{ name }}: pull request unlinked`
          : gt`${{ name }}: pull request linked`;
      case "task":
        return change.state === "started"
          ? gt`${{ name }}: started working`
          : gt`${{ name }}: stopped working`;
    }
  })();
  return (
    <View className="flex-row" style={{ gap: 12 }}>
      <NdText size="caption" className="min-w-0 flex-1 text-nd-muted">
        {text}
      </NdText>
      <NdText size="caption" className="text-nd-faint">
        <RelativeTime timestamp={createdAt} />
      </NdText>
    </View>
  );
}

function CommentBlock(props: {
  readonly environmentId: EnvironmentId;
  readonly comment: YunooIssueComment;
}) {
  const { author, body, createdAt } = props.comment;
  const nameOf = useActorName(props.environmentId);
  const bots = useEnvironmentBots(props.environmentId);
  const bot = author.type === "bot" ? bots.find((entry) => entry.id === author.botId) : undefined;
  return (
    <View style={{ gap: 6 }}>
      <View className="flex-row items-center" style={{ gap: 10 }}>
        {bot ? (
          <BotFace
            environmentId={props.environmentId}
            bot={bot}
            mood="idle"
            size={ND.smallFace}
            smallBadge
          />
        ) : null}
        <NdText weight="semibold" className="min-w-0 flex-1">
          {nameOf(author)}
        </NdText>
        <NdText size="caption" className="text-nd-faint">
          <RelativeTime timestamp={createdAt} />
        </NdText>
      </View>
      <PullRequestMarkdown markdown={body} />
    </View>
  );
}

/** The title and the text being rewritten. Leaving with changes asks first. */
function EditIssue(props: {
  readonly issue: EnvironmentYunooIssue;
  readonly error: string | null;
  readonly busy: boolean;
  readonly onSave: (fields: { title: string; description: string }) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { issue, busy } = props;
  const [title, setTitle] = useState(issue.title);
  const [description, setDescription] = useState(issue.description);
  const changed = title.trim() !== issue.title || description !== issue.description;
  const confirmLeave = (leave: () => void) =>
    changed
      ? Dialog.confirm({
          title: gt`Discard your changes?`,
          message: gt`The changes to this issue are lost.`,
          confirmText: gt`Discard`,
          destructive: true,
          onConfirm: leave,
        })
      : leave();
  usePreventRemove(changed, ({ data }) => confirmLeave(() => navigation.dispatch(data.action)));
  return (
    <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
      <ScreenScrollView
        className="flex-1 bg-nd-canvas"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 16 }}
      >
        <IssueTextFields
          title={title}
          onTitleChange={setTitle}
          titleMaxLength={300}
          description={description}
          onDescriptionChange={setDescription}
          disabled={busy}
          autoFocus
        />
        {props.error === null ? null : <ErrorText>{props.error}</ErrorText>}
      </ScreenScrollView>
      <NdPageActions>
        <NdPill
          className="flex-1"
          label={gt`Cancel`}
          disabled={busy}
          onPress={() => confirmLeave(props.onCancel)}
        />
        <NdPill
          strong
          className="flex-1"
          label={gt`Save`}
          busy={busy}
          disabled={!changed || title.trim() === ""}
          onPress={() => props.onSave({ title: title.trim(), description })}
        />
      </NdPageActions>
    </KeyboardAvoidingView>
  );
}

function ErrorText(props: { readonly children: string }) {
  return (
    <NdText
      selectable
      size="secondary"
      className="text-nd-negative"
      style={{ paddingHorizontal: ND.gutter, paddingVertical: 6 }}
    >
      {props.children}
    </NdText>
  );
}

function YunooIssuePage({ issue }: { readonly issue: EnvironmentYunooIssue }) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId } = issue;
  const statuses = useIssueStatusLabels();
  const bots = useEnvironmentBots(environmentId);
  const project = useProjects().find(
    (entry) => entry.environmentId === environmentId && entry.id === issue.projectId,
  );
  const detail = useEnvironmentQuery(
    yunooIssueEnvironment.detail({ environmentId, input: { id: issue.id } }),
  );
  const allowed = useAtomValue(yunooIssueEnvironment.update.permissionAtom(environmentId));
  const update = useAtomCommand(yunooIssueEnvironment.update, { reportFailure: false });
  const postComment = useAtomCommand(yunooIssueEnvironment.comment, { reportFailure: false });
  const openThread = useOpenThread();
  const bottomInset = useComposerBottomInset();
  const [composerHeight, setComposerHeight] = useState(0);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (command: () => Promise<Parameters<typeof issueCommandError>[0]>) => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const failure = issueCommandError(await command());
    inFlight.current = false;
    setBusy(false);
    setError(failure);
    return failure === null;
  };
  const patch = (fields: Omit<YunooIssueUpdateInput, "id">) =>
    run(() => update({ environmentId, input: { id: issue.id, ...fields } }));
  const { assignee } = issue;
  const assigned =
    assignee?.type === "bot" ? bots.find((bot) => bot.id === assignee.botId) : undefined;
  const botName = assigned?.name ?? gt({ context: "the bot on an issue" })`The bot`;
  const moveTo = (status: YunooIssueStatus) => {
    if (status === issue.status) return;
    if (!stopsBotTask(issue, status)) {
      void patch({ status });
      return;
    }
    Dialog.confirm({
      title: gt`Move ${{ key: issue.identifier }} to “${{ status: statuses[status] }}”?`,
      message: gt`${{ name: botName }} stops working on it.`,
      confirmText: gt({ context: "button, changes the state of an issue" })`Move`,
      destructive: true,
      onConfirm: () => void patch({ status }),
    });
  };
  const assign = (next: YunooIssueActor | null) => void patch({ assignee: next });

  if (editing)
    return (
      <>
        <AppBar title={issue.identifier} onBack={() => navigation.goBack()} guardBack />
        <EditIssue
          issue={issue}
          error={error}
          busy={busy}
          onCancel={() => {
            setError(null);
            setEditing(false);
          }}
          onSave={(fields) =>
            void patch(fields).then((saved) => {
              if (saved) setEditing(false);
            })
          }
        />
      </>
    );

  const activity = detail.data?.activity ?? [];
  const task = activity.findLast((entry) => entry.change.field === "task")?.change;
  const threadId = task?.field === "task" ? task.threadId : null;
  const pullRequestUrl = safePullRequestUrl(issue.pullRequestUrl);
  const timeline = detail.data ? issueTimeline(detail.data.comments, activity) : [];
  return (
    <>
      <AppBar
        title={issue.identifier}
        subtitle={project?.title}
        onBack={() => navigation.goBack()}
        actions={
          allowed
            ? [
                {
                  accessibilityLabel: gt`Edit the title and the text`,
                  icon: "pencil",
                  onPress: () => setEditing(true),
                },
              ]
            : []
        }
      />
      <View className="flex-1">
        <ScreenScrollView
          className="flex-1 bg-nd-canvas"
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentContainerStyle={{ paddingTop: 6, paddingBottom: composerHeight + 16 }}
        >
          <View style={{ gap: 10, paddingHorizontal: ND.gutter, paddingBottom: 10 }}>
            <NdText selectable size="title" accessibilityRole="header">
              {issue.title}
            </NdText>
            {issue.description.trim() === "" ? null : (
              <PullRequestDescription bare markdown={issue.description} />
            )}
          </View>
          {error === null ? null : <ErrorText>{error}</ErrorText>}
          <ChoiceRow
            title={gt({ context: "issue state" })`State`}
            value={statuses[issue.status]}
            leading={<IssueStatusIcon status={issue.status} />}
            disabled={busy}
            groups={
              allowed
                ? [
                    {
                      choices: YUNOO_ISSUE_STATUSES.map((status) => ({
                        key: status,
                        label: statuses[status],
                        leading: <IssueStatusIcon status={status} />,
                        selected: status === issue.status,
                        onPick: () => moveTo(status),
                      })),
                    },
                  ]
                : []
            }
          />
          <ActorRow
            environmentId={environmentId}
            projectId={issue.projectId}
            assignee={assignee}
            disabled={busy}
            {...(allowed ? { onPick: assign } : {})}
          />
          <PriorityRow
            priority={issue.priority}
            disabled={busy}
            {...(allowed ? { onPick: (priority) => void patch({ priority }) } : {})}
          />
          <TypedLabelsRow
            labels={issue.labels}
            disabled={busy}
            {...(allowed ? { onChange: (labels) => void patch({ labels }) } : {})}
          />
          {pullRequestUrl === null ? null : (
            <NdRow
              icon={PullRequestGlyph.pullRequest}
              title={gt`Pull request`}
              trailing={/\/(\d+)\/?$/.exec(pullRequestUrl)?.[1] ?? ""}
              chevron
              onPress={() => void tryOpenExternalUrl(pullRequestUrl, "pull-request")}
            />
          )}
          {threadId === null ? null : (
            <View
              className="flex-row"
              style={{ paddingHorizontal: ND.bubbleGutter, paddingTop: 12, paddingBottom: 4 }}
            >
              <NdPill
                className="flex-1"
                label={gt`Open the conversation`}
                onPress={() => openThread({ environmentId, threadId })}
              />
            </View>
          )}
          <NdSectionTitle>{gt`Activity`}</NdSectionTitle>
          <View style={{ gap: 18, paddingHorizontal: ND.gutter }}>
            {detail.data === null ? (
              detail.error === null ? (
                <AppActivityIndicator colorClassName="accent-nd-muted" />
              ) : (
                <>
                  <NdText size="secondary" className="text-nd-muted">
                    {detail.error}
                  </NdText>
                  <NdPill label={gt`Try again`} onPress={detail.refresh} />
                </>
              )
            ) : timeline.length === 0 ? (
              <NdText size="secondary" className="text-nd-muted">
                {gt`Nothing has happened here yet.`}
              </NdText>
            ) : (
              timeline.map((item) =>
                item.kind === "comment" ? (
                  <CommentBlock
                    key={item.entry.id}
                    environmentId={environmentId}
                    comment={item.entry}
                  />
                ) : (
                  <ActivityLine
                    key={item.entry.id}
                    environmentId={environmentId}
                    entry={item.entry}
                  />
                ),
              )
            )}
          </View>
        </ScreenScrollView>
        <KeyboardStickyView
          pointerEvents="box-none"
          style={{ position: "absolute", bottom: 0, left: 0, right: 0 }}
          offset={{ closed: 0, opened: bottomInset }}
        >
          <IssueCommentComposer
            ownerKey={`yunoo-issue-comment:${environmentId}:${issue.id}`}
            environmentId={environmentId}
            issueUrl={`yunoo-issue:${issue.id}`}
            label={issue.identifier}
            blocked={allowed ? null : gt`You cannot comment here.`}
            audiences={false}
            bottomInset={bottomInset}
            onSubmit={(body) =>
              run(() => postComment({ environmentId, input: { id: issue.id, body } }))
            }
            onHeightChange={setComposerHeight}
            onFocusChange={() => undefined}
          />
        </KeyboardStickyView>
      </View>
    </>
  );
}

/** An issue Yunoo keeps itself, read and changed from the phone. */
export function YunooIssueScreen({ route }: StaticScreenProps<YunooIssueParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const issueId = YunooIssueId.make(route.params.issueId);
  const { issues, environmentIds } = useEnvironmentYunooIssues();
  const issue = issues.find(
    (entry) => entry.environmentId === environmentId && entry.id === issueId,
  );
  // The last one read stays on screen while its environment is away.
  const [kept, setKept] = useState(issue);
  if (issue !== undefined && issue !== kept) setKept(issue);
  const gone = environmentIds.includes(environmentId);
  const shown = issue ?? (gone ? undefined : kept);
  return (
    <View className="flex-1 bg-nd-canvas">
      {shown ? (
        <YunooIssuePage key={shown.id} issue={shown} />
      ) : (
        <>
          <AppBar title={gt`Issue`} onBack={() => navigation.goBack()} />
          {gone ? (
            <NdEmptyState>{gt`This issue was deleted.`}</NdEmptyState>
          ) : (
            <View className="flex-1 items-center justify-center">
              <AppActivityIndicator colorClassName="accent-nd-muted" />
            </View>
          )}
        </>
      )}
    </View>
  );
}
