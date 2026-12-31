import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { parseMemoryIndex } from "@yunoo/client-runtime/state/bot-memory";
import { BotMemoryPath } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useOpenBotChat } from "../../features/bots/bot-home";
import { botPageTasks } from "../../features/bots/bot-page.logic";
import { useBotLead } from "../../features/bots/BotRows";
import { botFaceIsStale } from "../../features/bots/bots-list.logic";
import { useDisconnectedEnvironments } from "../../features/connection/useDisconnectedEnvironments";
import { cn } from "../../lib/cn";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { botMailEnvironment } from "../../state/bot-mail";
import { botEnvironment } from "../../state/bots";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentShellReadiness } from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import { BotActionsSheet } from "../discussions/BotActionsSheet";
import { useDiscussionsSpace } from "../discussions/discussions-space";
import { AwayMachinesRow } from "../discussions/MachineNotices";
import { ND } from "../metrics";
import { NdPageActions, NdPill } from "../NdPill";
import { NdRow } from "../NdRow";
import { NdText } from "../NdText";
import { botExchanges } from "./bot-exchanges.logic";
import { BotThreadsSheet } from "../threads/BotThreadsSheet";
import { botModelText } from "./bot-settings.logic";
import { useBotAutomationCount } from "./useBotAutomationCount";

const FACE_SIZE = 112;
const MEMORY_INDEX = BotMemoryPath.make("MEMORY.md");

/** Left out until it is known, and at zero. */
const countText = (count: number | null) => (count ? { trailing: count } : {});

/** Who a bot is, then what it has: each row opens its page. */
export function BotProfile(props: {
  readonly entry: DirectoryBot;
  /** Null when this phone may not edit it, or cannot now. */
  readonly onEdit: (() => void) | null;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const focused = useIsFocused();
  const openChat = useOpenBotChat();
  const { entry } = props;
  const { bot, environmentId } = entry;
  const [menuOpen, setMenuOpen] = useState(false);
  const [threadsSheet, setThreadsSheet] = useState<"unused" | "open" | "closed">("unused");
  const lead = useBotLead(entry);
  const stale = botFaceIsStale(entry);

  const { environments } = useDiscussionsSpace();
  const away = useDisconnectedEnvironments(
    environments.filter((environment) => environment.environmentId === environmentId),
  );
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const { synced } = useEnvironmentShellReadiness(environmentId);
  // A machine that is away keeps the threads it last sent; one still sending them has only some.
  const threads =
    synced || entry.offline
      ? botPageTasks(shells, environmentId, bot.id, entry.offline, bot.mainThreadId).length
      : null;
  const automations = useBotAutomationCount(environmentId, bot.id);
  const mail = useEnvironmentQuery(botMailEnvironment.list({ environmentId, input: {} })).data;
  const memory = useEnvironmentQuery(
    botEnvironment.memory({ environmentId, input: { id: bot.id, path: MEMORY_INDEX } }),
  ).data;
  const details = useEnvironmentQuery(
    botEnvironment.details({ environmentId, input: { id: bot.id } }),
  ).data;
  const providers = useEnvironmentServerConfig(environmentId)?.providers ?? [];

  const role = bot.role.trim();
  const about = [role, environments.length > 1 ? entry.environmentLabel : ""]
    .filter(Boolean)
    .join(" · ");
  const params = { environmentId: String(environmentId), botId: String(bot.id) };
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title=""
        onBack={props.onBack}
        actions={[
          {
            accessibilityLabel: gt`Actions for ${{ name: bot.name }}`,
            icon: "ellipsis",
            onPress: () => setMenuOpen(true),
          },
        ]}
      />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1 bg-nd-canvas"
        contentContainerStyle={{ paddingTop: 8, paddingBottom: 24 }}
      >
        <View
          className={cn("items-center", entry.offline && "opacity-55")}
          style={{ paddingHorizontal: ND.gutter, paddingBottom: 24 }}
        >
          <View className={cn(stale && "opacity-50")} style={{ marginBottom: 14 }}>
            <BotFace
              environmentId={environmentId}
              bot={bot}
              mood={entry.mood}
              size={FACE_SIZE}
              still={stale}
              visible={focused}
              tappable={!stale}
              smallBadge
            />
          </View>
          <NdText
            size="profileTitle"
            accessibilityRole="header"
            // The face says its state to those who see it.
            accessibilityLabel={lead === null ? bot.name : `${bot.name}, ${lead.text}`}
            className="text-center"
          >
            {bot.name}
          </NdText>
          {about === "" ? null : (
            <NdText className="mt-1 text-center text-nd-muted">{about}</NdText>
          )}
        </View>
        {away.length === 0 ? null : <AwayMachinesRow machines={away} />}
        <NdRow
          icon="bubble.left"
          title={gt`Threads`}
          {...countText(threads)}
          chevron
          onPress={() => setThreadsSheet("open")}
        />
        <NdRow
          icon="bubble.left.and.bubble.right"
          title={gt`Messages between bots`}
          {...countText(mail === null ? null : botExchanges(mail, bot.id).length)}
          chevron
          onPress={() => navigation.navigate("BotExchanges", params)}
        />
        <NdRow
          icon="flowchart"
          title={gt`Automations`}
          {...countText(automations)}
          chevron
          onPress={() => navigation.navigate("Automations")}
        />
        <NdRow
          icon="brain"
          title={gt`Memory`}
          {...countText(memory === null ? null : parseMemoryIndex(memory).length)}
          chevron
          onPress={() => navigation.navigate("BotMemoryPage", params)}
        />
        <NdRow
          icon="doc.text"
          title={gt({ context: "what a bot is told about its work, on its page" })`Instructions`}
          chevron
          onPress={() => navigation.navigate("BotInstructions", params)}
        />
        <NdRow
          icon="gearshape"
          title={gt`Settings`}
          {...(details === null
            ? {}
            : { trailing: botModelText(details, providers) ?? gt`Default` })}
          chevron
          onPress={() => navigation.navigate("BotSettings", params)}
        />
      </ScreenScrollView>
      <NdPageActions>
        <NdPill
          strong
          className="flex-1"
          label={gt({
            context: "button, opens the chat with a bot",
          })`Write to ${{ name: bot.name }}`}
          onPress={() => openChat(params)}
        />
      </NdPageActions>
      {threadsSheet === "unused" ? null : (
        <BotThreadsSheet
          entry={entry}
          openThreadId={null}
          open={threadsSheet === "open"}
          onClose={() => setThreadsSheet("closed")}
        />
      )}
      <BotActionsSheet
        entry={entry}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        ownPage={{ onEdit: props.onEdit }}
      />
    </View>
  );
}
