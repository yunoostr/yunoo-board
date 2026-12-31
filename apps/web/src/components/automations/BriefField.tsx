import { isHistoryTransaction } from "@tiptap/pm/history";
import { Selection, type Transaction } from "@tiptap/pm/state";
import {
  type Editor,
  EditorContent,
  type NodeViewProps,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
} from "@tiptap/react";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import type { AutomationReference, AutomationValue } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { Maximize2Icon, PlusIcon, TriangleAlertIcon } from "lucide-react";
import { use, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { indentCodeBlock, selectionInOneCodeBlock } from "~/composer-code-block";
import { stepCaretAcrossStyledEdge } from "~/composer-rich-text-doc";
import { enterInCode, newLineInRichText } from "~/composer-rich-writing";
import { caretLineDirection } from "~/composer-text-direction";
import { isPasteTransaction } from "~/composer-undo-grouping";
import { useStableCallback } from "~/hooks/useStableCallback";
import { ComposerCodeBlockWriting } from "../composerCodeBlockWriting";
import { Button } from "../ui/button";
import { InfoGroups, ReadOnly, StillToFill, ValueField } from "./automationFields";
import { InfoLooks } from "./automationInfos";
import { BriefCard, type OpenedBadge } from "./BriefCard";
import { isSameBrief, type OpenedBrief, openWhole, writeBrief } from "./briefDocument";
import {
  asCut,
  asPaste,
  copySelection,
  insertPick,
  placeAt,
  takeIn,
  takeOutAt,
  triggerAt,
  typeSign,
} from "./briefEditing";
import { type BriefLooks, BriefMarks, filesCited, showLooks } from "./briefMarks";
import { BriefMenu, type BriefPick, type BriefTrigger, useBriefMenu } from "./BriefMenu";
import { BRIEF_WRITING, briefSchema, InfoNode, pathOf } from "./briefNodes";
import type { BriefSkills } from "./briefSkills";
import { LargeBrief } from "./largeBrief";
import { type BriefPlaces, useBriefFiles } from "./useBriefFiles";

function BriefInfo(props: NodeViewProps) {
  const gt = useGT();
  const lookOf = use(InfoLooks);
  const { empty, Icon, label, lost } = lookOf({
    step: String(props.node.attrs.step),
    path: pathOf(props.node.attrs.path),
  });
  const said = lost ? gt`(its step is gone)` : empty === true ? gt`(it will be empty)` : null;
  return (
    <NodeViewWrapper
      as="span"
      contentEditable={false}
      className="brief-badge"
      data-badge="info"
      {...(said === null ? {} : { "data-state": "missing" })}
    >
      {said === null ? (
        <Icon className="size-3 shrink-0" />
      ) : (
        <TriangleAlertIcon aria-hidden className="size-3 shrink-0" />
      )}
      <span>{label}</span>
      {said === null ? null : <span className="sr-only">{said}</span>}
    </NodeViewWrapper>
  );
}

const EXTENSIONS = [
  ...BRIEF_WRITING,
  ...ComposerCodeBlockWriting,
  InfoNode.extend({ addNodeView: () => ReactNodeViewRenderer(BriefInfo) }),
  BriefMarks,
];
const SCHEMA = briefSchema();
/** Marks the change that shows a brief changed elsewhere: it is not typed here. */
const REOPENED = "automationBriefReopened";

const editorOf = (view: EditorView) => (view.dom as TiptapEditorHTMLElement).editor ?? null;

const isBlank = (editor: Editor) =>
  editor.state.doc.childCount === 1 &&
  editor.state.doc.firstChild?.type.name === "paragraph" &&
  editor.state.doc.firstChild.content.size === 0;

interface BriefFieldProps {
  readonly label: string;
  /** The setting it shows, as publishing names it. */
  readonly name: string;
  readonly value: AutomationValue;
  /** What to write, said while it is empty. */
  readonly hint: string;
  readonly skills: BriefSkills;
  readonly places: BriefPlaces;
  /** False where only text is kept: what earlier steps give has no place in it. */
  readonly takesInfos: boolean;
  readonly onChange: (value: AutomationValue) => void;
}

const NO_GROUPS: [] = [];

/**
 * What a bot or a scheduled task has to do, written as it reads. What is saved is its plain text,
 * to the character for all that is not typed in. One that cannot be shown whole is plain text here
 * too.
 */
export function BriefField(props: BriefFieldProps) {
  const [first, setFirst] = useState(() => openWhole(SCHEMA, props.value));
  const groups = use(InfoGroups);
  if (first !== null) {
    return <FormattedBrief {...props} first={first} onUnreadable={() => setFirst(null)} />;
  }
  return (
    <InfoGroups value={props.takesInfos ? groups : NO_GROUPS}>
      <ValueField
        multiline
        label={props.label}
        name={props.name}
        value={props.value}
        placeholder={props.hint}
        onChange={props.onChange}
      />
    </InfoGroups>
  );
}

function FormattedBrief(
  props: BriefFieldProps & {
    readonly first: NonNullable<ReturnType<typeof openWhole>>;
    /** The brief was changed elsewhere to one that cannot be shown whole. */
    readonly onUnreadable: () => void;
  },
) {
  const gt = useGT();
  const { first, label, places, skills, takesInfos, value } = props;
  const onUnreadable = useStableCallback(props.onUnreadable);
  const readOnly = use(ReadOnly);
  const large = use(LargeBrief);
  const infoLookOf = use(InfoLooks);
  const infoGroups = use(InfoGroups);
  const infos = (takesInfos ? infoGroups : []).flatMap((group) => {
    const given = group.infos.filter((info) => info.yesNo !== true);
    return given.length === 0 ? [] : [{ ...group, infos: given }];
  });
  const menuId = useId();
  /** The brief as it was opened, and the last one sent up. */
  const current = useRef<{
    opened: OpenedBrief;
    sent: AutomationValue;
    /** Sent up and not back yet: they are not changes made elsewhere. */
    onTheirWay: ReadonlyArray<AutomationValue>;
  }>({ opened: first.opened, sent: value, onTheirWay: [] });
  const wasTypedIn = useRef(false);
  /** The sign whose menu was closed: it stays closed for that one. */
  const dismissed = useRef<number | null>(null);
  const [files, setFiles] = useState(() => filesCited(first.doc).join("\n"));
  const [isEmpty, setIsEmpty] = useState(value.length === 0);
  const [trigger, setTrigger] = useState<BriefTrigger | null>(null);
  const [chosen, setChosen] = useState(0);
  const [badge, setBadge] = useState<OpenedBadge | null>(null);
  const pressed = useRef(0);

  const fileOf = useBriefFiles(places, files === "" ? [] : files.split("\n"));
  const { groups, isSearching } = useBriefMenu({ trigger, skills, infos, places });
  const items = groups.flatMap((group) => group.items);
  const isMenuOpen =
    trigger !== null &&
    (items.length > 0 ||
      (trigger.words !== "" &&
        (trigger.sign === "@"
          ? infos.length > 0 || places.project !== null
          : trigger.sign === "$" && skills.offered.length > 0)));
  const at = Math.min(chosen, Math.max(0, items.length - 1));

  const closeMenu = () => {
    dismissed.current = trigger?.from ?? null;
    setTrigger(null);
  };
  const pick = (view: EditorView, choice: BriefPick) => {
    if (trigger === null) return;
    insertPick(view, trigger, choice);
    setTrigger(null);
  };
  const onTransaction = (
    shown: Editor,
    transaction: Transaction,
    appended: ReadonlyArray<Transaction>,
  ) => {
    // The caret put in code by the same click shows its marks, which moves what follows.
    if (appended.some((each) => each.docChanged)) {
      setBadge(
        (now) =>
          now && { ...now, pos: appended.reduce((pos, each) => each.mapping.map(pos), now.pos) },
      );
    }
    if (transaction.docChanged) {
      setBadge(null);
      setIsEmpty(isBlank(shown));
      setFiles(filesCited(shown.state.doc).join("\n"));
    }
    const next = shown.isFocused ? triggerAt(shown.view) : null;
    if (next?.from !== dismissed.current) dismissed.current = null;
    const isTyped =
      transaction.docChanged &&
      !isHistoryTransaction(transaction) &&
      !isPasteTransaction(transaction) &&
      transaction.getMeta(REOPENED) === undefined;
    setTrigger((now) => {
      if (next === null || dismissed.current !== null || (now === null && !isTyped)) return null;
      return now?.from === next.from && now.sign === next.sign && now.words === next.words
        ? now
        : next;
    });
    if (transaction.docChanged) setChosen(0);
  };
  const onUpdate = (shown: Editor) => {
    const { opened, onTheirWay, sent } = current.current;
    const next = writeBrief(shown.state.doc, opened);
    if (isSameBrief(next, sent)) return;
    current.current = { opened, sent: next, onTheirWay: [...onTheirWay, next] };
    props.onChange(next);
  };
  const onKey = (view: EditorView, event: KeyboardEvent): boolean => {
    const written = editorOf(view);
    if (written === null) return false;
    // An input method takes its own keys.
    if (event.isComposing || event.keyCode === 229) return event.key === "Enter";
    const isPlain = !event.metaKey && !event.ctrlKey && !event.altKey;
    if (isMenuOpen && isPlain) {
      if (items.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        const step = event.key === "ArrowDown" ? 1 : -1;
        setChosen((at + step + items.length) % items.length);
        return true;
      }
      const item = items[at];
      if (item !== undefined && !event.shiftKey && (event.key === "Enter" || event.key === "Tab")) {
        pick(view, item.pick);
        return true;
      }
      if (event.key === "Escape") {
        closeMenu();
        return true;
      }
    }
    if (event.key === "Escape" && large !== null && large.place !== null) {
      large.close();
      return true;
    }
    if (event.key === "Tab" && isPlain && selectionInOneCodeBlock(view.state)) {
      return indentCodeBlock(view.state, event.shiftKey ? "out" : "in", (tr) => view.dispatch(tr));
    }
    if (event.key === "Enter") {
      return !isPlain || (enterInCode(view) ?? newLineInRichText(written));
    }
    if (
      isPlain &&
      !event.shiftKey &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
      view.state.selection.empty
    ) {
      const isBack = (event.key === "ArrowLeft") === (caretLineDirection(view.state) !== "rtl");
      const step = stepCaretAcrossStyledEdge(view.state, isBack ? -1 : 1);
      if (step === null) return false;
      view.dispatch(step);
      return true;
    }
    return false;
  };
  const onCopy = (view: EditorView, event: ClipboardEvent, isCut: boolean): boolean => {
    if (event.clipboardData === null) return false;
    const nameOf = (info: AutomationReference) => infoLookOf(info).label;
    if (!copySelection(view, event.clipboardData, current.current.opened, nameOf)) return false;
    event.preventDefault();
    if (isCut && !readOnly) view.dispatch(asCut(view.state.tr.deleteSelection()).scrollIntoView());
    return true;
  };
  const onClick = (view: EditorView, target: EventTarget | null) => {
    const element = target instanceof Element ? target.closest<HTMLElement>("[data-badge]") : null;
    const kind = element?.dataset.badge;
    if (element === null || (kind !== "skill" && kind !== "file" && kind !== "page")) return;
    const pos = view.posAtDOM(element, 0);
    // An atom, or the code decorated as one.
    const node = view.state.doc.nodeAt(pos);
    const code = element.dataset.name;
    if (node === null) return;
    setBadge({
      id: (pressed.current += 1),
      kind,
      name: code ?? String(node.attrs.skillName ?? node.attrs.path ?? node.attrs.label),
      address: kind === "page" ? String(node.attrs.url) : null,
      pos,
    });
  };

  const handleKey = useStableCallback(onKey);
  const handleCopy = useStableCallback(onCopy);
  const handleClick = useStableCallback(onClick);
  const handleTransaction = useStableCallback(onTransaction);
  const handleUpdate = useStableCallback(onUpdate);
  const handleBlur = useStableCallback(() => setTrigger(null));
  const handleTakeIn = useStableCallback((view: EditorView, data: DataTransfer | null) => {
    const written = editorOf(view);
    return written !== null && data !== null && takeIn(written, data, takesInfos, asPaste);
  });
  const editor = useEditor(
    {
      extensions: EXTENSIONS,
      content: first.doc.toJSON(),
      editable: !readOnly,
      // Pasted text is read here, as the brief is.
      enablePasteRules: false,
      editorProps: {
        attributes: {
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": label,
          ...(readOnly ? { "aria-disabled": "true" } : {}),
          class: "composer-tiptap brief-writing",
        },
        handleKeyDown: (view, event) => {
          if (!handleKey(view, event)) return false;
          event.preventDefault();
          event.stopPropagation();
          return true;
        },
        handleClick: (view, _pos, event) => {
          handleClick(view, event.target);
          return false;
        },
        handlePaste: (view, event) => handleTakeIn(view, event.clipboardData),
        handleDrop: (view, event, _slice, isMoved) => {
          if (isMoved || event.dataTransfer === null || event.dataTransfer.files.length > 0) {
            return false;
          }
          const target = view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (target === null) return false;
          const { tr } = view.state;
          view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(target.pos))));
          view.focus();
          return handleTakeIn(view, event.dataTransfer);
        },
        handleDOMEvents: {
          copy: (view, event) => handleCopy(view, event, false),
          cut: (view, event) => handleCopy(view, event, true),
        },
      },
      onTransaction: ({ appendedTransactions, editor: shown, transaction }) =>
        handleTransaction(shown, transaction, appendedTransactions),
      onUpdate: ({ editor: shown }) => handleUpdate(shown),
      onFocus: () => {
        wasTypedIn.current = true;
      },
      onBlur: handleBlur,
    },
    [],
  );

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a brief changed elsewhere, by an undo or another version, is opened again
  useEffect(() => {
    if (editor === null) return;
    const { onTheirWay, opened, sent } = current.current;
    const back = onTheirWay.findIndex((each) => isSameBrief(each, value));
    if (back !== -1) {
      current.current = { opened, sent, onTheirWay: onTheirWay.slice(back + 1) };
      return;
    }
    if (isSameBrief(sent, value)) return;
    const next = openWhole(editor.schema, value);
    if (next === null) return onUnreadable();
    current.current = { opened: next.opened, sent: value, onTheirWay: [] };
    const { tr } = editor.state;
    tr.replaceWith(0, tr.doc.content.size, next.doc.content);
    editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta(REOPENED, true));
  }, [editor, onUnreadable, value]);

  const looks: BriefLooks = {
    skill: skills.stateOf,
    file: fileOf,
    says: (kind, state) =>
      state === "other"
        ? skills.otherSaid
        : state !== "missing"
          ? undefined
          : kind === "skill"
            ? gt`No skill has this name`
            : gt`This file was not found`,
  };
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the badges are drawn by the editor, from what is known of their names by now
  useEffect(() => {
    if (editor !== null) showLooks(editor.view, looks);
  }, [editor, looks]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the text keeps the focus and tells a screen reader what its menu marks
  useEffect(() => {
    const dom = editor?.view.dom;
    if (dom === undefined) return;
    dom.setAttribute("aria-label", label);
    if (isMenuOpen) {
      dom.setAttribute("aria-controls", menuId);
      if (items.length > 0) dom.setAttribute("aria-activedescendant", `${menuId}-${at}`);
      else dom.removeAttribute("aria-activedescendant");
    } else {
      dom.removeAttribute("aria-controls");
      dom.removeAttribute("aria-activedescendant");
    }
  }, [editor, label, isMenuOpen, menuId, items.length, at]);

  // One editor for both places: it moves with its caret and all that can be undone.
  const [host] = useState(() => document.createElement("div"));
  const slot = useRef<HTMLDivElement>(null);
  const place = large?.place ?? null;
  const placed = useRef(place);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- moves the editor's own element where the brief is now written
  useLayoutEffect(() => {
    (place ?? slot.current)?.append(host);
    if (placed.current === place) return;
    placed.current = place;
    editor?.view.focus();
  }, [editor, host, place]);

  const isLarge = place !== null;
  return (
    <div className="flex flex-col gap-1.5" hidden={isLarge}>
      <div className="flex min-h-6 items-center gap-2">
        <span className="min-w-0 flex-1 text-sm text-muted-foreground">{label}</span>
        {large === null ? null : (
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={gt({ context: "verb, gives a text more room" })`Enlarge`}
            onClick={large.open}
          >
            <Maximize2Icon />
          </Button>
        )}
      </div>
      <div ref={slot} />
      {createPortal(
        <div
          className="brief-field"
          data-large={isLarge ? "" : undefined}
          data-read-only={readOnly ? "" : undefined}
        >
          <EditorContent editor={editor} />
          {isEmpty ? (
            <div aria-hidden className="brief-hint">
              <p>{props.hint}</p>
              {readOnly ? null : (
                <p className="text-xs text-muted-foreground">
                  {skills.offered.length === 0 ? null : (
                    <span className="block">
                      <kbd>$</kbd> {gt({ context: "after the $ key: what it inserts" })`a skill`}
                    </span>
                  )}
                  {infos.length === 0 && places.project === null ? null : (
                    <span className="block">
                      <kbd>@</kbd>{" "}
                      {infos.length === 0
                        ? gt({ context: "after the @ key: what it inserts" })`a file`
                        : places.project === null
                          ? gt({
                              context: "after the @ key: what it inserts",
                            })`what an earlier step gives`
                          : gt({
                              context: "after the @ key: what it inserts",
                            })`a file, or what an earlier step gives`}
                    </span>
                  )}
                </p>
              )}
            </div>
          ) : null}
        </div>,
        host,
      )}
      {readOnly || (infos.length === 0 && places.project === null) ? null : (
        <Button
          variant="ghost-muted"
          size="xs"
          className="self-start"
          // The text keeps its caret, where the sign goes.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (editor !== null) typeSign(editor, wasTypedIn.current);
          }}
        >
          <PlusIcon />
          {gt({ context: "verb, puts a file or an info in a text" })`Insert`}
        </Button>
      )}
      <StillToFill name={props.name} />
      {editor === null || trigger === null || !isMenuOpen ? null : (
        <BriefMenu
          id={menuId}
          groups={groups}
          isSearching={isSearching}
          chosen={at}
          placeOf={() => editor.view.coordsAtPos(trigger.from)}
          onChoose={setChosen}
          onPick={(choice) => pick(editor.view, choice)}
        />
      )}
      {editor === null || badge === null ? null : (
        <BriefCard
          key={badge.id}
          badge={badge}
          anchor={{
            contextElement: editor.view.dom,
            getBoundingClientRect: () => placeAt(editor.view, badge.pos),
          }}
          skills={skills}
          wrong={
            badge.kind === "page"
              ? undefined
              : looks.says(badge.kind, looks[badge.kind](badge.name))
          }
          environmentId={places.environmentId}
          onRemove={
            readOnly
              ? null
              : () => {
                  setBadge(null);
                  takeOutAt(editor, badge.pos);
                }
          }
          onClose={() => setBadge(null)}
        />
      )}
    </div>
  );
}
