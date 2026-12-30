import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { type EnvironmentId, type PreviewSessionSnapshot, ThreadId } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { browserTabTitle, browserTabUrl } from "../../features/browser/browserTabs";
import {
  BROWSER_APPEARANCES,
  BROWSER_VIEWPORTS,
  useBrowserTabCommands,
} from "../../features/browser/useBrowserTabCommands";
import { useThreadShell } from "../../state/entities";
import { ChatSheet, ChatSheetGap, ChatSheetTitle } from "../chat/ChatSheet";
import { useCloseChatSheet } from "../chat/chatContext";
import { NdRow } from "../NdRow";
import { SelectedMark } from "./MenuItemsSheet";
import { useBotName } from "./useBotName";

type Page = "menu" | "size" | "zoom" | "appearance" | "site-data";

type TabOptions = {
  readonly environmentId: EnvironmentId;
  readonly tab: PreviewSessionSnapshot;
  /** Without its picture, a tab can only be opened on this phone or closed. */
  readonly streaming: boolean;
  readonly onFullScreen: () => void;
  readonly pictureInPicture: { readonly active: boolean; readonly toggle: () => void } | null;
  readonly onPaste: (() => void) | null;
  readonly onReleaseControl: (() => void) | null;
};

/** The « … » of the browser: how the tab is shown, who holds it, and what to throw away. */
export function BrowserTabSheet(props: TabOptions & { readonly onClosed: () => void }) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const commands = useBrowserTabCommands(props.environmentId, props.tab);
  const [opened, setPage] = useState<Page>("menu");
  const page = props.streaming ? opened : "menu";
  const back = () => setPage("menu");
  return (
    <ChatSheet onClosed={props.onClosed}>
      {page === "menu" ? (
        <TabMenu {...props} commands={commands} onOpen={setPage} />
      ) : page === "size" ? (
        <>
          <ChatSheetTitle title={gt`Page size`} onBack={back} />
          {BROWSER_VIEWPORTS.map((option) => (
            <ChoiceRow
              key={option.id}
              title={resolveMessage(option.title)}
              selected={option.id === commands.viewportId}
              onPress={() => void commands.resize(option.setting)}
            />
          ))}
        </>
      ) : page === "appearance" ? (
        <>
          <ChatSheetTitle title={gt`Appearance`} onBack={back} />
          {BROWSER_APPEARANCES.map((option) => (
            <ChoiceRow
              key={option.id}
              title={resolveMessage(option.title)}
              selected={option.id === commands.colorScheme}
              onPress={() => void commands.run({ colorScheme: option.id })}
            />
          ))}
        </>
      ) : page === "zoom" ? (
        <>
          <ChatSheetTitle
            title={gt`Zoom`}
            trailing={gt`${{ percent: commands.zoomPercent }}%`}
            onBack={back}
          />
          <NdRow icon="plus" title={gt`Zoom in`} onPress={() => void commands.zoomBy(1)} />
          <NdRow icon="minus" title={gt`Zoom out`} onPress={() => void commands.zoomBy(-1)} />
          <NdRow
            icon="magnifyingglass"
            title={gt`Actual size`}
            onPress={() => void commands.resetZoom()}
          />
        </>
      ) : (
        <SiteDataPage onBack={back} onClear={(clear) => void commands.run({ clear })} />
      )}
    </ChatSheet>
  );
}

function TabMenu(
  props: TabOptions & {
    readonly commands: ReturnType<typeof useBrowserTabCommands>;
    readonly onOpen: (page: Page) => void;
  },
) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const close = useCloseChatSheet();
  const { environmentId, tab, commands, streaming } = props;
  const { pictureInPicture, onPaste, onReleaseControl } = props;
  const thread = useThreadShell(scopeThreadRef(environmentId, ThreadId.make(String(tab.threadId))));
  const botName = useBotName(environmentId, thread?.source.botId);
  const viewport = BROWSER_VIEWPORTS.find((option) => option.id === commands.viewportId);
  const appearance = BROWSER_APPEARANCES.find((option) => option.id === commands.colorScheme);
  return (
    <>
      <ChatSheetTitle title={browserTabTitle(tab, resolveMessage)} />
      {streaming ? (
        <>
          <NdRow
            icon="iphone"
            title={gt`Page size`}
            trailing={
              viewport
                ? resolveMessage(viewport.title)
                : gt({ context: "page size option" })`Custom`
            }
            onPress={() => props.onOpen("size")}
          />
          <NdRow
            icon="magnifyingglass"
            title={gt`Zoom`}
            trailing={gt`${{ percent: commands.zoomPercent }}%`}
            onPress={() => props.onOpen("zoom")}
          />
          <NdRow
            icon="moon"
            title={gt`Appearance`}
            trailing={appearance && resolveMessage(appearance.title)}
            onPress={() => props.onOpen("appearance")}
          />
          <ChatSheetGap />
          <NdRow
            icon="arrow.up.left.and.arrow.down.right"
            title={gt`Full screen page`}
            onPress={() => close(props.onFullScreen)}
          />
          {pictureInPicture ? (
            <NdRow
              icon="rectangle.on.rectangle"
              title={pictureInPicture.active ? gt`Exit picture in picture` : gt`Picture in picture`}
              onPress={() => close(pictureInPicture.toggle)}
            />
          ) : null}
        </>
      ) : null}
      {commands.openOnDevice ? (
        <NdRow
          icon="arrow.up.right"
          title={gt`Open on this phone`}
          onPress={() => close(commands.openOnDevice ?? undefined)}
        />
      ) : null}
      {onPaste ? (
        <NdRow
          icon="doc.on.doc"
          title={gt({ context: "verb" })`Paste`}
          onPress={() => close(onPaste)}
        />
      ) : null}
      {onReleaseControl ? (
        <NdRow
          icon="robot"
          title={
            botName === null ? gt`Release control` : gt`Give control back to ${{ name: botName }}`
          }
          onPress={() => close(onReleaseControl)}
        />
      ) : null}
      {streaming || commands.openOnDevice ? <ChatSheetGap /> : null}
      {streaming ? (
        <>
          <NdRow
            icon="arrow.clockwise"
            title={gt`Reload everything`}
            onPress={() => close(() => void commands.run({ hardReload: true }))}
          />
          <NdRow
            icon="trash"
            title={gt`Clear site data`}
            onPress={() => props.onOpen("site-data")}
          />
        </>
      ) : null}
      <NdRow
        icon="xmark"
        title={gt`Close tab`}
        disabled={!commands.canClose}
        onPress={() => close(() => void commands.close())}
      />
    </>
  );
}

function SiteDataPage(props: {
  readonly onBack: () => void;
  readonly onClear: (what: "cookies" | "cache") => void;
}) {
  const gt = useGT();
  const close = useCloseChatSheet();
  return (
    <>
      <ChatSheetTitle title={gt`Site data`} onBack={props.onBack} />
      <NdRow
        icon="trash"
        title={gt`Clear cookies`}
        onPress={() => close(() => props.onClear("cookies"))}
      />
      <NdRow
        icon="trash"
        title={gt`Clear cache`}
        onPress={() => close(() => props.onClear("cache"))}
      />
    </>
  );
}

/** The other pages open in the thread's browser. Mounted while open. */
export function BrowserTabsSheet(props: {
  readonly tabs: ReadonlyArray<PreviewSessionSnapshot>;
  readonly selectedId: string | null;
  readonly onSelect: (tabId: string) => void;
  readonly onClosed: () => void;
}) {
  const gt = useGT();
  return (
    <ChatSheet onClosed={props.onClosed}>
      <ChatSheetTitle title={gt({ context: "browser tabs menu" })`Tabs`} />
      <TabRows {...props} />
    </ChatSheet>
  );
}

function TabRows(props: Omit<Parameters<typeof BrowserTabsSheet>[0], "onClosed">) {
  const resolveMessage = useMessages();
  const close = useCloseChatSheet();
  return props.tabs.map((tab) => (
    <ChoiceRow
      key={tab.tabId}
      title={browserTabTitle(tab, resolveMessage)}
      subtitle={browserTabUrl(tab) || undefined}
      selected={tab.tabId === props.selectedId}
      onPress={() => close(() => props.onSelect(tab.tabId))}
    />
  ));
}

function ChoiceRow(props: {
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  return <NdRow {...props} trailing={props.selected ? <SelectedMark /> : undefined} />;
}
