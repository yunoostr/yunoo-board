import { useAtomValue } from "@effect/atom-react";
import { botThreads } from "@yunoo/client-runtime/state/botStatus";
import type { Bot, BotMemoryPath, EnvironmentId } from "@yunoo/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { EllipsisIcon, PencilIcon, SmileIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { workspaceAreaProps } from "~/lib/workspaceFocus";
import {
  botEnvironment,
  useBotDetails,
  useBotMail,
  useBotMemory,
  useDisconnectedEnvironments,
  useEnvironmentBots,
} from "~/state/bots";
import { useVisibleThreadShells } from "~/state/entities";
import { findEnvironmentBot, hasSeveralEnvironments } from "../../bots/botAddress.logic";
import { BotEnvironmentBadge } from "../../bots/BotEnvironment";
import { type BotProfileTab, parseMemoryIndex } from "../../bots/botProfile.logic";
import { useBotAutomations } from "../../bots/useBotAutomations";
import { BotFieldError } from "../../settings/BotFieldError";
import { BotDeleteDialog, useBotSettings } from "../../settings/BotSettingsPanel";
import { useBotMood } from "../../sidebar/useBotMood";
import { Button } from "../../ui/button";
import {
  Menu,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../../ui/menu";
import { SidebarInset, useSidebarMobile } from "../../ui/sidebar";
import { EmptyState } from "../EmptyState";
import { FlatFace } from "../FlatFace";
import { PageButton } from "../PageButton";
import { Panel } from "../Panel";
import { RowTab, TabRow } from "../TabRow";
import { listedBotThreads } from "../team/team.logic";
import { useTabPanel } from "../useTabPanel";
import { BotAutomations } from "./BotAutomations";
import { BotExchanges } from "./BotExchanges";
import { botExchanges } from "./botExchanges.logic";
import { BotIdentityDialog } from "./BotIdentityDialog";
import { botInstructionsKey } from "./BotInstructions";
import { BotMemory } from "./BotMemory";
import { BotProfile } from "./BotProfile";
import { BotThreads } from "./BotThreads";
import { FaceDialog } from "./FaceDialog";
import { dropText } from "./keptText";

const FACE_SIZE = 72;

type HeaderDialog = "look" | "identity" | "delete";

function BotHeader(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly face: ReactNode;
  readonly folder: string | null;
  readonly canEdit: boolean;
  /** True when the bots span several environments: the header then names this one. */
  readonly showEnvironment: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { bot, environmentId } = props;
  const [dialog, setDialog] = useState<HeaderDialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { save } = useBotSettings(environmentId, bot);
  const canEditLook = useAtomValue(botEnvironment.setPicture.permissionAtom(environmentId));
  const canDelete = useAtomValue(botEnvironment.remove.permissionAtom(environmentId));
  // A small window has no room for the button beside the name.
  const { isMobile } = useSidebarMobile();
  const faceInMenu = canEditLook && isMobile;
  const close = () => setDialog(null);
  return (
    <header className="mb-6 flex items-center gap-4">
      {props.face}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2.5">
          <h1 className="truncate text-xl leading-7 font-semibold">{bot.name}</h1>
          {props.showEnvironment ? <BotEnvironmentBadge environmentId={environmentId} /> : null}
        </div>
        {bot.role === "" ? null : (
          <p className="truncate text-nd-body text-nd-text-muted">{bot.role}</p>
        )}
        <BotFieldError message={error} />
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {props.canEdit || faceInMenu || canDelete ? (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Actions for ${{ title: bot.name }}`}
                />
              }
            >
              <EllipsisIcon aria-hidden />
            </MenuTrigger>
            <MenuPopup align="end">
              {props.canEdit ? (
                <MenuItem onClick={() => setDialog("identity")}>
                  <PencilIcon />
                  <MenuItemLabel>{gt`Name and role`}</MenuItemLabel>
                </MenuItem>
              ) : null}
              {faceInMenu ? (
                <MenuItem onClick={() => setDialog("look")}>
                  <SmileIcon />
                  <MenuItemLabel>{gt`Change face`}</MenuItemLabel>
                </MenuItem>
              ) : null}
              {(props.canEdit || faceInMenu) && canDelete ? <MenuSeparator /> : null}
              {canDelete ? (
                <MenuItem
                  variant="destructive"
                  onClick={() => {
                    setError(null);
                    setDialog("delete");
                  }}
                >
                  <Trash2Icon />
                  <MenuItemLabel>{gt`Delete bot`}</MenuItemLabel>
                </MenuItem>
              ) : null}
            </MenuPopup>
          </Menu>
        ) : null}
        {canEditLook && !isMobile ? (
          <PageButton onClick={() => setDialog("look")}>{gt`Change face`}</PageButton>
        ) : null}
        <PageButton
          primary
          render={
            <Link to="/bots/$environmentId/$botId" params={{ environmentId, botId: bot.id }} />
          }
        >
          {gt`Message ${{ name: bot.name }}`}
        </PageButton>
      </div>
      {dialog === "look" ? (
        <FaceDialog environmentId={environmentId} bot={bot} onClose={close} />
      ) : dialog === "identity" ? (
        <BotIdentityDialog bot={bot} save={save} onClose={close} />
      ) : null}
      <BotDeleteDialog
        environmentId={environmentId}
        bot={bot}
        folder={props.folder}
        open={dialog === "delete"}
        onOpenChange={(open) => (open ? undefined : close())}
        onDeleted={() => {
          dropText(botInstructionsKey(environmentId, bot));
          return navigate({ to: "/bots" });
        }}
        onError={setError}
      />
    </header>
  );
}

function BotPageBody(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly tab: BotProfileTab;
  /** The bots of its machine. */
  readonly bots: ReadonlyArray<Bot>;
  /** False while `bots` may still miss some. */
  readonly loaded: boolean;
  readonly showEnvironment: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { bot, environmentId, tab } = props;
  const threads = botThreads(useVisibleThreadShells(), environmentId, bot.id);
  const listed = listedBotThreads(threads, bot).toSorted((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt),
  );
  const mood = useBotMood(threads);
  const canEdit = useAtomValue(botEnvironment.update.permissionAtom(environmentId));
  const details = useBotDetails(environmentId, bot.id);
  const automations = useBotAutomations(environmentId, bot);
  const memory = useBotMemory(environmentId, bot.id, "MEMORY.md" as BotMemoryPath);
  const notes = parseMemoryIndex(memory.data ?? "").toSorted((left, right) =>
    (right.date ?? "").localeCompare(left.date ?? ""),
  );
  const feed = botExchanges(threads, useBotMail(environmentId), bot.id);
  const [note, setNote] = useState<BotMemoryPath | null>(null);
  const tabPanel = useTabPanel(tab);
  const onTab = (next: BotProfileTab, nextNote: BotMemoryPath | null = null) => {
    setNote(nextNote);
    void navigate({
      to: "/bots/$environmentId/$botId/profile",
      params: { environmentId, botId: bot.id },
      search: next === "profile" ? {} : { tab: next },
      replace: true,
    });
  };
  const content = {
    profile: (
      <BotProfile
        environmentId={environmentId}
        bot={bot}
        canEdit={canEdit}
        threads={listed}
        automations={automations}
        memory={memory}
        notes={notes}
        details={details}
        onTab={onTab}
      />
    ),
    tasks: <BotThreads environmentId={environmentId} bot={bot} threads={listed} />,
    activity: (
      <BotExchanges
        environmentId={environmentId}
        bot={bot}
        feed={feed}
        bots={props.bots}
        loaded={props.loaded}
      />
    ),
    automations: <BotAutomations environmentId={environmentId} bot={bot} read={automations} />,
    memory: (
      <BotMemory
        key={note ?? "all"}
        environmentId={environmentId}
        bot={bot}
        memory={memory}
        notes={notes}
        folder={details.data?.folder ?? null}
        initialPath={note}
      />
    ),
  }[tab];
  return (
    <div className="mx-auto flex w-full max-w-(--nd-page-width) flex-1 flex-col p-8 max-md:p-4">
      <BotHeader
        environmentId={environmentId}
        bot={bot}
        face={<FlatFace environmentId={environmentId} bot={bot} mood={mood} size={FACE_SIZE} />}
        folder={details.data?.folder ?? null}
        canEdit={canEdit}
        showEnvironment={props.showEnvironment}
      />
      <div className="mb-7 overflow-x-auto border-b border-nd-line pb-3 [scrollbar-width:none]">
        <TabRow label={gt`Bot sections`} value={tab} onValueChange={(next) => onTab(next)}>
          <RowTab value="profile" {...tabPanel.tab("profile")}>{gt`Profile`}</RowTab>
          <RowTab value="tasks" count={listed.length} {...tabPanel.tab("tasks")}>
            {gt`Threads`}
          </RowTab>
          <RowTab value="activity" count={feed.exchanges.length} {...tabPanel.tab("activity")}>
            {gt`Between bots`}
          </RowTab>
          <RowTab
            value="automations"
            count={
              automations.state === "ready"
                ? automations.automations.length + automations.tasks.length
                : undefined
            }
            {...tabPanel.tab("automations")}
          >
            {gt`Automations`}
          </RowTab>
          <RowTab
            value="memory"
            count={memory.data === null ? undefined : notes.length}
            {...tabPanel.tab("memory")}
          >
            {gt`Memory`}
          </RowTab>
        </TabRow>
      </div>
      <div {...tabPanel.panel} className="flex flex-1 flex-col">
        {content}
      </div>
    </div>
  );
}

/** A bot's page in the new design. The ids come from the address bar, so they may name no bot. */
export function BotPage({
  environmentId,
  botId,
  tab = "profile",
}: {
  readonly environmentId: string;
  readonly botId: string;
  readonly tab?: BotProfileTab | undefined;
}) {
  const gt = useGT();
  const { entries, loaded } = useEnvironmentBots();
  const found = findEnvironmentBot(entries, environmentId, botId);
  // Its bots leave the list with it and come back when it reconnects, so the page waits for it.
  const disconnected = useDisconnectedEnvironments().find(
    (candidate) => candidate.environmentId === environmentId,
  );
  return (
    <SidebarInset {...workspaceAreaProps("bot-profile", 1)} panels>
      <Panel className="flex-1">
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {found !== undefined ? (
            <BotPageBody
              key={`${found.environmentId}:${found.bot.id}`}
              bot={found.bot}
              environmentId={found.environmentId}
              tab={tab}
              bots={entries.flatMap((entry) =>
                entry.environmentId === found.environmentId ? [entry.bot] : [],
              )}
              loaded={loaded}
              showEnvironment={hasSeveralEnvironments(entries)}
            />
          ) : disconnected !== undefined ? (
            <EmptyState title={gt`${{ label: disconnected.label }} is disconnected.`} />
          ) : loaded ? (
            <EmptyState
              title={gt`Bot not found`}
              description={gt`This bot no longer exists.`}
              action={<PageButton render={<Link to="/bots" />}>{gt`The team`}</PageButton>}
            />
          ) : null}
        </div>
      </Panel>
    </SidebarInset>
  );
}
