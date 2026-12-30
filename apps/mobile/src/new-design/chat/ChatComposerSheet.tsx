import { useNavigation } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/models";
import type { BotId, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { BotFace } from "../../components/BotFace";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import type { ExistingThreadSettingsRouteParams } from "../../features/threads/ThreadSettingsSheet";
import { useCanMoveThreadWorkspace } from "../../features/threads/useThreadWorkspace";
import { useThreadToolItems } from "../../features/threads/useThreadToolItems";
import type { ComposerMediaSource } from "../../lib/composerImages";
import type { SelectableMarkdownSkill } from "../../native/SelectableMarkdownText.types";
import { useEnvironmentBots } from "../../state/bot-directory";
import { ND } from "../metrics";
import type { AppSymbolName } from "../../components/ui/AppSymbol.android";
import { DraftFolderPage, DraftRows } from "../new-message/DraftFolder";
import { ChatModelPage } from "./ChatModelPage";
import { NdRow } from "../NdRow";
import { ChatSheet, ChatSheetGap, ChatSheetTitle } from "./ChatSheet";
import { useCloseChatSheet } from "./chatContext";

type Page = "menu" | "file" | "mention" | "skill" | "model" | "folder" | "tools";

export interface ChatComposerSheetProps {
  readonly environmentId: EnvironmentId;
  readonly thread: EnvironmentThreadShell;
  /** Null for a thread not started yet, which has no page of its own to open. */
  readonly settings: ExistingThreadSettingsRouteParams | null;
  /** The thread is not started yet, and where it will work is chosen here. */
  readonly choosesFolder: boolean;
  readonly supportsFiles: boolean;
  readonly skills: ReadonlyArray<SelectableMarkdownSkill>;
  readonly offersGoal: boolean;
  readonly modelName: string;
  readonly projectName: string | null;
  readonly machineName: string | null;
  /** Set while the next message can shorten the history first. */
  readonly compact: {
    readonly tokens: string;
    readonly on: boolean;
    readonly toggle: () => void;
  } | null;
  readonly onPickMedia: (source: ComposerMediaSource) => void;
  readonly onPickFiles: () => void;
  /** Writes it at the caret, then gives the field back its keyboard. */
  readonly onInsert: (piece: string) => void;
  /** The same for what only works as the first word. */
  readonly onInsertFirst: (command: string) => void;
  readonly onOpenSettings: () => void;
  readonly onClosed: (acted: boolean) => void;
}

/** The « + » of the message field: what to join, then what the bot works with. */
export function ChatComposerSheet(props: ChatComposerSheetProps) {
  const [page, setPage] = useState<Page>("menu");
  const back = () => setPage("menu");
  return (
    <ChatSheet onClosed={props.onClosed}>
      {page === "menu" ? (
        <MenuPage {...props} onOpen={setPage} />
      ) : page === "file" ? (
        <FilePage {...props} onBack={back} />
      ) : page === "mention" ? (
        <MentionPage {...props} onBack={back} />
      ) : page === "skill" ? (
        <SkillPage {...props} onBack={back} />
      ) : page === "model" ? (
        <ChatModelPage thread={props.settings} onBack={back} onOpenAll={props.onOpenSettings} />
      ) : page === "folder" ? (
        props.choosesFolder ? (
          <DraftFolderPage onBack={back} />
        ) : (
          <FolderPage {...props} onBack={back} />
        )
      ) : (
        <ToolsPage {...props} onBack={back} />
      )}
    </ChatSheet>
  );
}

type PageProps = ChatComposerSheetProps & { readonly onBack: () => void };

function MenuPage(props: ChatComposerSheetProps & { readonly onOpen: (page: Page) => void }) {
  const gt = useGT();
  const close = useCloseChatSheet();
  const { onOpen, compact } = props;
  return (
    <>
      <NdRow
        icon="paperclip"
        title={props.supportsFiles ? gt`Photo or file` : gt`Photo Library`}
        onPress={() =>
          props.supportsFiles ? onOpen("file") : close(() => props.onPickMedia("library"))
        }
      />
      <NdRow
        icon="camera"
        title={gt`Camera`}
        onPress={() => close(() => props.onPickMedia("camera"))}
      />
      <NdRow
        icon="at"
        title={gt({ context: "verb, name a bot, a thread or a file in the message" })`Mention`}
        onPress={() => onOpen("mention")}
      />
      <NdRow icon="square.on.circle" title={gt`Skill or command`} onPress={() => onOpen("skill")} />
      <ChatSheetGap />
      {props.choosesFolder ? (
        <DraftRows modelName={props.modelName} onOpen={onOpen} />
      ) : (
        <NdRow
          icon="robot"
          title={gt`Model`}
          trailing={props.modelName}
          onPress={() => onOpen("model")}
        />
      )}
      {props.settings === null ? null : (
        <>
          <NdRow
            icon="folder"
            title={gt({ context: "the project, branch and machine a thread works in" })`Folder`}
            {...(props.projectName === null ? {} : { trailing: props.projectName })}
            onPress={() => onOpen("folder")}
          />
          <NdRow icon="terminal" title={gt`Thread tools`} onPress={() => onOpen("tools")} />
        </>
      )}
      {compact === null ? null : (
        <NdRow
          icon="arrow.down.right.and.arrow.up.left"
          title={gt`Shorten the history first`}
          trailing={
            compact.on
              ? gt({ context: "a setting is on" })`Yes`
              : gt({ context: "a setting is off" })`No`
          }
          subtitle={gt`${{ tokens: compact.tokens }} tokens so far`}
          onPress={compact.toggle}
        />
      )}
    </>
  );
}

function FilePage(props: PageProps) {
  const gt = useGT();
  const close = useCloseChatSheet();
  return (
    <>
      <ChatSheetTitle title={gt`Photo or file`} onBack={props.onBack} />
      <NdRow
        icon="photo"
        title={gt`Photo Library`}
        onPress={() => close(() => props.onPickMedia("library"))}
      />
      <NdRow
        icon="doc.text"
        title={gt`Choose Files`}
        onPress={() => close(() => props.onPickFiles())}
      />
    </>
  );
}

function MentionPage(props: PageProps) {
  const gt = useGT();
  const close = useCloseChatSheet();
  const ownBot: BotId | null = props.thread.source.botId ?? null;
  const bots = useEnvironmentBots(props.environmentId).filter((bot) => bot.id !== ownBot);
  return (
    <>
      <ChatSheetTitle
        title={gt({ context: "verb, name a bot, a thread or a file in the message" })`Mention`}
        onBack={props.onBack}
      />
      {bots.map((bot) => (
        <NdRow
          key={bot.id}
          leading={
            <BotFace
              environmentId={props.environmentId}
              bot={bot}
              mood="idle"
              size={ND.smallFace}
            />
          }
          title={bot.name}
          onPress={() => close(() => props.onInsert(`bot:${bot.id} `))}
        />
      ))}
      {bots.length === 0 ? null : <ChatSheetGap />}
      {/* The list over the field takes both from there: it searches as one types. */}
      <NdRow
        icon="text.bubble"
        title={gt`A thread`}
        onPress={() => close(() => props.onInsert("@"))}
      />
      <NdRow
        icon="doc.text"
        title={gt`A project file`}
        onPress={() => close(() => props.onInsert("@"))}
      />
    </>
  );
}

function SkillPage(props: PageProps) {
  const gt = useGT();
  const close = useCloseChatSheet();
  return (
    <>
      <ChatSheetTitle title={gt`Skills`} onBack={props.onBack} />
      {props.skills.map((skill) => (
        <NdRow
          key={skill.name}
          icon="square.on.circle"
          title={skill.displayName ?? skill.name}
          onPress={() => close(() => props.onInsert(`$${skill.name} `))}
        />
      ))}
      {props.skills.length === 0 ? null : <ChatSheetGap />}
      {props.offersGoal ? (
        <NdRow
          icon="target"
          title={gt`Give it a goal`}
          onPress={() => close(() => props.onInsertFirst("/goal "))}
        />
      ) : null}
      <NdRow
        icon="chevron.left.forwardslash.chevron.right"
        title={gt`A command`}
        onPress={() => close(() => props.onInsertFirst("/"))}
      />
    </>
  );
}

function FolderPage(props: PageProps) {
  const gt = useGT();
  const close = useCloseChatSheet();
  const navigation = useNavigation();
  const { thread } = props;
  const canMove = useCanMoveThreadWorkspace(props.environmentId);
  const route = { environmentId: props.environmentId, threadId: thread.id };
  return (
    <>
      <ChatSheetTitle
        title={gt({ context: "the project, branch and machine a thread works in" })`Folder`}
        onBack={props.onBack}
      />
      <NdRow
        icon="folder"
        title={gt`Project`}
        trailing={props.projectName ?? gt`None`}
        {...(canMove
          ? {
              onPress: () =>
                close(() => navigation.navigate("ThreadWorkspace", { ...route, mode: "project" })),
            }
          : {})}
      />
      <NdRow
        icon="arrow.triangle.branch"
        title={gt`Branch`}
        trailing={thread.branch ?? gt`None`}
        onPress={() => close(() => navigation.navigate("GitBranches", route))}
      />
      {props.machineName === null ? null : (
        <NdRow icon="server.rack" title={gt`Machine`} trailing={props.machineName} />
      )}
    </>
  );
}

/** The thread's pages that already exist. The full page of tools comes with its own ticket. */
function ToolsPage(props: PageProps) {
  const gt = useGT();
  const close = useCloseChatSheet();
  const navigation = useNavigation();
  const route = { environmentId: props.environmentId, threadId: props.thread.id };
  const live = useThreadToolItems({
    environmentId: props.environmentId,
    threadId: String(props.thread.id),
    draft: false,
    reply: null,
  });
  return (
    <>
      <ChatSheetTitle title={gt`Tools`} onBack={props.onBack} />
      <NdRow
        icon="file.diff"
        title={gt`Changes`}
        onPress={() => close(() => navigation.navigate("ThreadReview", route))}
      />
      <NdRow
        icon="terminal"
        title={gt`Terminal`}
        onPress={() => close(() => navigation.navigate("ThreadTerminal", route))}
      />
      <NdRow
        icon="folder"
        title={gt`Files`}
        onPress={() => close(() => navigation.navigate("ThreadFiles", route))}
      />
      <NdRow
        icon="arrow.triangle.branch"
        title={gt`Git`}
        onPress={() => close(() => navigation.navigate("GitOverview", route))}
      />
      <LiveTool icon="globe" item={live.browser} />
      <LiveTool icon="iphone" item={live.devicePreview} />
      <LiveTool icon="list.number" item={live.queue} />
    </>
  );
}

/** A tool that is only there while the thread has something in it. */
function LiveTool(props: { readonly icon: AppSymbolName; readonly item: AppBarMenuItem | null }) {
  const close = useCloseChatSheet();
  const { item } = props;
  if (item === null || !("onPress" in item)) return null;
  return (
    <NdRow
      icon={props.icon}
      title={item.title}
      trailing={item.subtitle}
      onPress={() => close(item.onPress)}
    />
  );
}
