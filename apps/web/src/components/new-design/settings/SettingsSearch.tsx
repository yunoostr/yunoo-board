import { T, useGT, useMessages } from "gt-react";
import { SearchIcon } from "lucide-react";
import { useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { SETTINGS_SECTION_LABELS } from "../../settings/settingsSearch";
import { useSettingsSearch } from "../../settings/useSettingsNavigation";
import { Button } from "../../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { SettingsSectionIcon } from "./SettingsSectionList";

const LIST_ID = "settings-search-results";
const resultId = (id: string) => `settings-search-result-${id}`;

function scrollResultIntoView(row: HTMLElement | null) {
  row?.scrollIntoView({ block: "nearest" });
}

/** The magnifier of the settings, and the field and results it opens. */
export function SettingsSearch({ pathname }: { readonly pathname: string }) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  // A result takes the focus itself; closed any other way, it goes back to the magnifier.
  const pickedRef = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const {
    inputRef,
    query,
    results,
    isSearching,
    activeIndex,
    scrollActive,
    search,
    clear,
    handleKeyDown,
    openResult,
    preloadSection,
    highlight,
  } = useSettingsSearch({
    pathname,
    onShortcut: () => {
      pickedRef.current = false;
      setOpen(true);
    },
    onPick: () => {
      pickedRef.current = true;
      // Without a closing animation the field is gone before the setting takes the focus, and the
      // settings dialog would claim a focus left nowhere.
      triggerRef.current?.focus();
      setOpen(false);
    },
  });
  const hasResults = results.length > 0;
  const activeResult = isSearching ? results[activeIndex] : undefined;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) pickedRef.current = false;
        else clear();
        setOpen(next);
      }}
    >
      <PopoverTrigger
        ref={triggerRef}
        render={<Button size="icon-sm" variant="ghost" aria-label={gt`Search settings`} />}
      >
        <SearchIcon />
      </PopoverTrigger>
      <PopoverPopup
        align="end"
        padding="none"
        width="md"
        aria-label={gt`Search settings`}
        initialFocus={inputRef}
        finalFocus={() => (pickedRef.current ? false : triggerRef.current)}
      >
        <div className="flex h-10 items-center gap-2 border-b border-nd-line px-3">
          <SearchIcon aria-hidden className="size-4 shrink-0 text-nd-text-muted" />
          {/* Native search inputs clear on Escape even during IME composition. */}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => search(event.currentTarget.value)}
            onKeyDown={handleKeyDown}
            placeholder={gt`Search`}
            aria-label={gt`Search settings`}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={isSearching && hasResults}
            aria-controls={isSearching && hasResults ? LIST_ID : undefined}
            aria-activedescendant={activeResult ? resultId(activeResult.id) : undefined}
            className="min-w-0 flex-1 bg-transparent text-nd-body text-nd-text outline-none placeholder:text-nd-text-muted"
          />
        </div>
        {isSearching && hasResults ? (
          <div
            id={LIST_ID}
            role="listbox"
            aria-label={gt`Settings search results`}
            className="max-h-90 overflow-y-auto p-1.5"
          >
            {results.map((item, index) => (
              <div
                key={item.id}
                id={resultId(item.id)}
                ref={scrollActive && index === activeIndex ? scrollResultIntoView : undefined}
                role="option"
                aria-selected={index === activeIndex}
                onMouseMove={() => highlight(index)}
                onPointerEnter={() => preloadSection(item.to)}
                onClick={() => openResult(item)}
                className={cn(
                  "flex min-h-10 cursor-pointer items-center gap-2.5 rounded-nd-row px-2.5 py-1",
                  index === activeIndex && "bg-nd-control",
                )}
              >
                <SettingsSectionIcon to={item.to} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-nd-body text-nd-text">{m(item.title)}</span>
                  <span className="block truncate text-xs text-nd-text-muted">
                    {m(SETTINGS_SECTION_LABELS[item.to])}
                  </span>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p role="status" className="px-3 py-6 text-center text-xs text-nd-text-muted">
            {isSearching ? <T>No settings found</T> : <T>Type the name of a setting.</T>}
          </p>
        )}
      </PopoverPopup>
    </Popover>
  );
}
