import type { DesignElement, DesignOperation, DesignProps } from "@yunoo/contracts";
import { type DesignColorMode, savedColorIn } from "@yunoo/shared/designLibrary";
import { T, useGT } from "gt-react";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { type ReactElement, type ReactNode, use, useState } from "react";

import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import { deleteOf, updateOf } from "../designChanges";
import { DesignField } from "../DesignFields";
import { textStyle } from "../designText";
import { fontPatch } from "../fonts/fontsOfText";
import { DesignColorFields } from "../style/DesignColorFields";
import { DesignTextFields } from "../style/DesignTextFields";
import { ColorModeChoice } from "./ColorModeChoice";
import { DesignLibraryContext, savedName } from "./designLibrary";
import { SWATCH_CLASS } from "./SavedColors";

/** As large as a row lets a style be seen. */
const LARGEST_SAMPLE = 26;

export interface DesignLibraryPanelProps {
  readonly disabled: boolean;
  /** Of the file, as it is seen. */
  readonly revision: number;
  readonly fileColors: () => ReadonlyArray<string>;
  /** Settings to show on the drawing without keeping them. Null shows it as it is. */
  readonly onPreview: (id: string, props: DesignProps | null) => void;
  readonly onChange: (operations: ReadonlyArray<DesignOperation>) => void;
  /** Null for a server that has none. */
  readonly components: ReactNode;
}

/** What is saved for the whole file: each change of it is seen on every page that follows it. */
export function DesignLibraryPanel({
  disabled,
  revision,
  fileColors,
  onPreview,
  onChange,
  components,
}: DesignLibraryPanelProps) {
  const gt = useGT();
  const library = use(DesignLibraryContext);
  const [mode, setMode] = useState<DesignColorMode>("light");
  /** Just made, so its settings open by themselves. */
  const [made, setMade] = useState<string | null>(null);
  if (library === null) return null;
  const { colors, styles, make } = library;
  const add = (type: "color" | "text-style", props: DesignProps) => {
    const { id, operations } = make(type, props);
    onChange(operations);
    setMade(id);
  };
  const saved = (element: DesignElement) => ({
    element,
    disabled,
    isNew: element.id === made,
    onOpened: () => setMade(null),
    onClose: () => onPreview(element.id, null),
    onSet: (props: DesignProps) => onChange([updateOf(element, props)]),
    onDelete: () => onChange([deleteOf(element, revision)]),
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 pb-4">
      <LibrarySection
        title={gt`Colors`}
        addLabel={gt`New saved color`}
        onAdd={
          disabled
            ? null
            : () =>
                add("color", {
                  name: gt`Color ${{ number: colors.length + 1 }}`,
                  light: "#808080",
                })
        }
      >
        {colors.length === 0 ? (
          <EmptyNote>
            <T>Save a color to use it on every page, and change it everywhere at once.</T>
          </EmptyNote>
        ) : (
          <>
            <ul className="grid grid-cols-6 gap-1.5 px-2">
              {colors.map((color) => {
                const name = savedName(color) ?? gt`Untitled`;
                return (
                  <li key={color.id}>
                    <SavedPopover
                      {...saved(color)}
                      trigger={
                        <button
                          type="button"
                          aria-label={name}
                          className={SWATCH_CLASS}
                          style={{ backgroundColor: savedColorIn(color, mode) }}
                        />
                      }
                    >
                      {(isClosing) => (
                        <SavedColorFields
                          color={color}
                          mode={mode}
                          disabled={disabled}
                          isClosing={isClosing}
                          fileColors={fileColors}
                          onMode={setMode}
                          onPreview={(props) => onPreview(color.id, props)}
                          onSet={(props) => onChange([updateOf(color, props)])}
                        />
                      )}
                    </SavedPopover>
                  </li>
                );
              })}
            </ul>
            <div className="px-2 pt-2">
              <ColorModeChoice label={gt`Colors shown here`} mode={mode} onChoose={setMode} />
            </div>
          </>
        )}
      </LibrarySection>
      <LibrarySection
        title={gt({ context: "saved ways of writing a text" })`Texts`}
        addLabel={gt`New text style`}
        onAdd={
          disabled
            ? null
            : () =>
                add("text-style", {
                  name: gt`Style ${{ number: styles.length + 1 }}`,
                  fontSize: 16,
                })
        }
      >
        {styles.length === 0 ? (
          <EmptyNote>
            <T>Save how a text is written to give others the same look.</T>
          </EmptyNote>
        ) : (
          <ul>
            {styles.map((style) => (
              <li key={style.id}>
                <SavedPopover {...saved(style)} trigger={<StyleRow style={style} />}>
                  {() => (
                    <div className="px-4 pb-4">
                      <DesignTextFields
                        props={style.props}
                        isStyle
                        disabled={disabled}
                        onSet={(props) => onChange([updateOf(style, props)])}
                        onFont={(font) => {
                          onChange([updateOf(style, fontPatch(style.props, font))]);
                          return true;
                        }}
                      />
                    </div>
                  )}
                </SavedPopover>
              </li>
            ))}
          </ul>
        )}
      </LibrarySection>
      {components}
    </div>
  );
}

const EmptyNote = ({ children }: { readonly children: ReactNode }) => (
  <p className="px-2 text-muted-foreground text-xs">{children}</p>
);

function LibrarySection({
  title,
  addLabel,
  onAdd,
  children,
}: {
  readonly title: string;
  readonly addLabel: string;
  /** Null when nothing can be changed. */
  readonly onAdd: (() => void) | null;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title}>
      <div className="flex h-8 items-center justify-between ps-2">
        <h3 className="font-medium text-xs">{title}</h3>
        {onAdd === null ? null : (
          <Button size="icon-xs" variant="ghost-muted" aria-label={addLabel} onClick={onAdd}>
            <PlusIcon />
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}

/** A style, written in itself. Its size is said beside it, as a large one would not fit. */
function StyleRow({ style, ...props }: { readonly style: DesignElement }) {
  const gt = useGT();
  const { fontSize } = style.props;
  const size = typeof fontSize === "number" ? fontSize : 16;
  const { fontFamily, fontWeight, fontStyle, textTransform, letterSpacing, textDecorationLine } =
    textStyle(style.props);
  return (
    <button
      type="button"
      {...props}
      className="flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-start outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-accent"
    >
      <span
        className="min-w-0 flex-1 truncate"
        style={{
          fontFamily,
          fontWeight,
          fontStyle,
          textTransform,
          letterSpacing,
          textDecorationLine,
          fontSize: Math.min(LARGEST_SAMPLE, size),
          lineHeight: 1.3,
        }}
      >
        {savedName(style) ?? gt`Untitled`}
      </span>
      <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
        {Math.round(size * 100) / 100}
      </span>
    </button>
  );
}

/** The settings of something saved, with its name and the way to take it out of the library. */
function SavedPopover({
  element,
  disabled,
  isNew,
  trigger,
  onOpened,
  onClose,
  onSet,
  onDelete,
  children,
}: {
  readonly element: DesignElement;
  readonly disabled: boolean;
  readonly isNew: boolean;
  readonly trigger: ReactElement;
  readonly onOpened: () => void;
  readonly onClose: () => void;
  readonly onSet: (props: DesignProps) => void;
  readonly onDelete: () => void;
  readonly children: (isClosing: boolean) => ReactNode;
}) {
  const gt = useGT();
  const [isOpen, setIsOpen] = useState(false);
  const name = savedName(element) ?? "";
  if (isNew && !isOpen) {
    setIsOpen(true);
    onOpened();
  }
  return (
    <Popover
      open={isOpen}
      onOpenChange={(next) => {
        setIsOpen(next);
        // Closed in the middle of a drag, nothing of it stays on the drawing.
        if (!next) onClose();
      }}
    >
      <SharedTooltipTrigger
        label={name}
        disabled={element.type !== "color"}
        render={<PopoverTrigger render={trigger} />}
      />
      <PopoverPopup side="right" align="start" sideOffset={12} padding="none" width="sm">
        <section aria-label={name}>
          <div className="flex items-center gap-1 p-3">
            <div className="min-w-0 flex-1">
              <DesignField
                maxLength={200}
                disabled={disabled}
                aria-label={gt`Name`}
                value={name}
                onCommit={(next) => {
                  if (next.trim() !== "" && next.trim() !== name) onSet({ name: next.trim() });
                }}
              />
            </div>
            {disabled ? null : (
              <SharedTooltipTrigger
                label={gt`Delete. What uses it keeps its look.`}
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    aria-label={gt`Delete ${{ name }}`}
                    onClick={() => {
                      setIsOpen(false);
                      onDelete();
                    }}
                  />
                }
              >
                <Trash2Icon />
              </SharedTooltipTrigger>
            )}
          </div>
          {children(!isOpen)}
        </section>
      </PopoverPopup>
    </Popover>
  );
}

function SavedColorFields({
  color,
  mode,
  disabled,
  isClosing,
  fileColors,
  onMode,
  onPreview,
  onSet,
}: {
  readonly color: DesignElement;
  readonly mode: DesignColorMode;
  readonly disabled: boolean;
  readonly isClosing: boolean;
  readonly fileColors: () => ReadonlyArray<string>;
  readonly onMode: (mode: DesignColorMode) => void;
  readonly onPreview: (props: DesignProps | null) => void;
  readonly onSet: (props: DesignProps) => void;
}) {
  const gt = useGT();
  const isSame = typeof color.props.dark !== "string";
  return (
    <>
      <div className="px-3 pb-3">
        <ColorModeChoice label={gt`Value to set`} mode={mode} onChoose={onMode} />
      </div>
      <DesignColorFields
        key={mode}
        disabled={disabled}
        isClosing={isClosing}
        fileColors={fileColors}
        color={savedColorIn(color, mode)}
        onPreview={(next) => onPreview(next === null ? null : { [mode]: next })}
        // A saved color is always whole: how see-through it is belongs to what uses it.
        onCommit={(next) => onSet({ [mode]: next.slice(0, 7) })}
      >
        {disabled || mode === "light" || isSame ? null : (
          <Button size="sm" variant="outline" onClick={() => onSet({ dark: null })}>
            <T>Same as light</T>
          </Button>
        )}
      </DesignColorFields>
      {mode === "dark" && isSame ? (
        <p className="px-3 pb-3 text-muted-foreground text-xs">
          <T>The same as in the light until you choose another one here.</T>
        </p>
      ) : null}
    </>
  );
}
