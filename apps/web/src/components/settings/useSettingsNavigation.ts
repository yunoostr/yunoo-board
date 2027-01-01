import { resolveEventKeys } from "@yunoo/shared/keybindings";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from "react";

import { BOT_DETAIL_PREFIX } from "./settingsBotPaths";
import { scrollToSettingsTarget } from "./settingsLayout";
import {
  revealSettingsSearchTarget,
  searchSettings,
  settingsNavGroups,
  type SettingsPath,
  type SettingsSearchItem,
} from "./settingsSearch";
import {
  useAvailableSettingsSearchItems,
  useHasAppProtectionEnvironment,
  useHasBotSecretsEnvironment,
  useHasComposioEnvironment,
  useHasMcpGatewayEnvironment,
  useHasSecretProvidersEnvironment,
} from "./useAvailableSettingsSearchItems";
import { useSettingsSectionPrefetch } from "./useSettingsSectionPrefetch";

// Detail pages without a nav entry highlight the page that links to them.
export const SETTINGS_DETAIL_PAGE_PARENTS: Readonly<Record<string, SettingsPath>> = {
  "/settings/diagnostics": "/settings/maintenance",
  "/settings/open-source-licenses": "/settings/about",
};

function settingsNavPath(pathname: string): string {
  return pathname.startsWith(BOT_DETAIL_PREFIX)
    ? "/settings/bots"
    : (SETTINGS_DETAIL_PAGE_PARENTS[pathname] ?? pathname);
}

/** The sections that show only where some machine turns on what they set. */
export interface OptionalSettingsSections {
  readonly secrets: boolean;
  readonly tools: boolean;
  readonly composio: boolean;
  readonly appProtection: boolean;
  readonly vault: boolean;
}

export function useOptionalSettingsSections(pathname: string): OptionalSettingsSections {
  const appProtection = useHasAppProtectionEnvironment();
  return {
    secrets: useHasSecretProvidersEnvironment(),
    tools: useHasMcpGatewayEnvironment(),
    composio: useHasComposioEnvironment(),
    // Its own page keeps its place while the server's settings load.
    appProtection: appProtection || pathname === "/settings/app-protection",
    vault: useHasBotSecretsEnvironment(),
  };
}

/** The settings sections to list, the open one, and how to open another. */
export function useSettingsSections(pathname: string, optional: OptionalSettingsSections) {
  const navigate = useNavigate();
  const activePath = settingsNavPath(pathname);
  const navGroups = settingsNavGroups(
    optional.secrets,
    optional.tools,
    optional.composio,
    optional.appProtection,
    optional.vault,
  );
  const openSection = (to: SettingsPath) => {
    void navigate({
      to,
      hash: "",
      replace: true,
      hashScrollIntoView: false,
    });
  };
  return {
    navGroups,
    isActive: (to: SettingsPath) => activePath === to || activePath.startsWith(`${to}/`),
    openSection,
  };
}

/** The settings search: its text, its results and the keys that move through them. */
export function useSettingsSearch({
  pathname,
  onShortcut,
  onPick,
}: {
  readonly pathname: string;
  /** Runs before a search shortcut focuses the field, to show it. */
  readonly onShortcut: () => void;
  /** Runs before a result opens. */
  readonly onPick: () => void;
}) {
  const m = useMessages();
  const navigate = useNavigate();
  const preloadSection = useSettingsSectionPrefetch();
  const currentHash = useLocation({ select: (location) => location.hash });
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [scrollActive, setScrollActive] = useState(true);
  const results = searchSettings(query, useAvailableSettingsSearchItems(), m);
  const maxIndex = Math.max(results.length - 1, 0);
  // Persist the clamp so a shrink-then-recover of results keeps the clamped highlight.
  if (activeIndex > maxIndex) {
    setScrollActive(true);
    setActiveIndex(maxIndex);
  }

  const handleShortcut = useEffectEvent(onShortcut);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- window keydown listener for the find and slash search shortcuts
  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const eventKeys = resolveEventKeys(event);
      const isFindShortcut =
        eventKeys.has("f") && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
      // Shift is allowed only when the layout types "/" with it (German Shift+7); Shift on
      // the physical Slash key types "?" or "," instead.
      const isSlashShortcut =
        eventKeys.has("/") &&
        (event.key === "/" || !event.shiftKey) &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey;
      if (!isFindShortcut && !isSlashShortcut) return;

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        ((isSlashShortcut &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)) ||
          target.closest(
            '[role="dialog"]:not([data-app-modal]), [aria-modal="true"]:not([data-app-modal]), [data-slot$="popup"]:not([data-app-modal]), [data-context-menu="true"], [data-keybinding-capture]',
          ) !== null)
      ) {
        return;
      }

      event.preventDefault();
      handleShortcut();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const search = (next: string) => {
    setQuery(next);
    setScrollActive(true);
    setActiveIndex(0);
  };
  const clear = () => search("");
  const openResult = (item: SettingsSearchItem) => {
    clear();
    onPick();
    const targetId = item.targetId ?? item.id;
    revealSettingsSearchTarget(targetId);
    if (pathname === item.to && currentHash.replace(/^#/, "") === targetId) {
      scrollToSettingsTarget(targetId);
      return;
    }
    void navigate({
      to: item.to,
      hash: targetId,
      replace: true,
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: true },
    });
  };
  const moveTo = (index: number) => {
    setScrollActive(true);
    setActiveIndex(index);
    const result = results[index];
    if (result) preloadSection(result.to);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && (query || event.repeat)) {
      event.preventDefault();
      event.stopPropagation();
      clear();
      return;
    }
    if (results.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveTo((activeIndex + 1) % results.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveTo((activeIndex - 1 + results.length) % results.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const result = results[activeIndex];
      if (result) openResult(result);
    }
  };

  return {
    inputRef,
    query,
    results,
    isSearching: query.trim().length > 0,
    activeIndex,
    /** Whether the highlighted result came from the keys, so it scrolls into view. */
    scrollActive,
    search,
    clear,
    handleKeyDown,
    openResult,
    preloadSection,
    highlight: (index: number) => {
      setScrollActive(false);
      setActiveIndex(index);
    },
  };
}
