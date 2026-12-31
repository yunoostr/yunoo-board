import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

import { MENTION, SKILL } from "./briefDocument";
import { citedPath } from "./briefFiles.logic";

/** What is known of a name in the brief; `unknown` claims nothing: it could not be read. */
export type SkillState = "known" | "other" | "missing" | "unknown";
export type FileState = "file" | "folder" | "missing" | "unknown";

/** How the names in the brief show, from what is known of the bot's skills and of the files. */
export interface BriefLooks {
  readonly skill: (name: string) => SkillState;
  readonly file: (path: string) => FileState;
  /** What is wrong with a name, in a sentence. */
  readonly says: (kind: "skill" | "file", state: SkillState | FileState) => string | undefined;
}

/** A name the brief cites, at its place in its block. */
interface Citation {
  readonly from: number;
  readonly to: number;
  readonly kind: "skill" | "file" | "code";
  readonly name: string;
}

const cited = new WeakMap<ProseMirrorNode, ReadonlyArray<Citation>>();

/** What a block cites. Blocks do not change in place: only the one typed in is read again. */
const citationsOf = (block: ProseMirrorNode): ReadonlyArray<Citation> => {
  const known = cited.get(block);
  if (known !== undefined) return known;
  const found: Array<Citation> = [];
  const read = (node: ProseMirrorNode, at: number) => {
    if (node.type.spec.code === true) return;
    if (node.type.name === SKILL) {
      found.push({ from: at, to: at + 1, kind: "skill", name: String(node.attrs.skillName) });
    } else if (node.type.name === MENTION) {
      found.push({ from: at, to: at + 1, kind: "file", name: String(node.attrs.path) });
    } else if (node.isText) {
      if (node.marks.some((mark) => mark.type.name === "code")) {
        found.push({ from: at, to: at + node.nodeSize, kind: "code", name: node.text ?? "" });
      }
    } else {
      node.forEach((child, offset) => read(child, at + 1 + offset));
    }
  };
  read(block, 0);
  cited.set(block, found);
  return found;
};

/** The files the brief may name: those marked as files, and code that reads as a path. */
export const filesCited = (doc: ProseMirrorNode): ReadonlyArray<string> => {
  const names = new Set<string>();
  for (const block of doc.children) {
    for (const { kind, name } of citationsOf(block)) {
      if (kind === "file") names.add(name);
      else if (kind === "code" && citedPath(name) !== null) names.add(name);
    }
  }
  return [...names];
};

const decorationsOf = (doc: ProseMirrorNode, looks: BriefLooks): DecorationSet => {
  const decorations: Array<Decoration> = [];
  doc.forEach((block, start) => {
    for (const { from, kind, name, to } of citationsOf(block)) {
      if (kind === "code") {
        // Code stays code, to type in; a skill or a file it names exactly shows as one.
        const skillName = /^\$?([\w:-]+)$/.exec(name)?.[1];
        const skill = skillName === undefined ? "unknown" : looks.skill(skillName);
        const isSkill = skill === "known" || skill === "other";
        if (!isSkill && (citedPath(name) === null || looks.file(name) !== "file")) continue;
        const said = isSkill ? looks.says("skill", skill) : undefined;
        decorations.push(
          Decoration.inline(start + from, start + to, {
            class: "brief-badge",
            "data-badge": isSkill ? "skill" : "file",
            "data-name": isSkill ? skillName : name,
            ...(said === undefined ? {} : { "data-state": "missing", title: said }),
          }),
        );
        continue;
      }
      const state = kind === "skill" ? looks.skill(name) : looks.file(name);
      const said = looks.says(kind, state);
      if (said === undefined) continue;
      decorations.push(
        Decoration.node(start + from, start + to, { "data-state": "missing", title: said }),
      );
    }
  });
  return DecorationSet.create(doc, decorations);
};

interface Marks {
  readonly looks: BriefLooks | null;
  readonly shown: DecorationSet;
}
const MARKS = new PluginKey<Marks>("automationBriefMarks");

/** Shows the names as what is known of them now says. It changes nothing of the brief. */
export const showLooks = (view: EditorView, looks: BriefLooks) =>
  view.dispatch(view.state.tr.setMeta(MARKS, looks));

export const BriefMarks = Extension.create({
  name: "automationBriefMarks",
  addProseMirrorPlugins: () => [
    new Plugin<Marks>({
      key: MARKS,
      state: {
        init: () => ({ looks: null, shown: DecorationSet.empty }),
        apply: (tr, marks) => {
          const looks = (tr.getMeta(MARKS) as BriefLooks | undefined) ?? marks.looks;
          return looks === null || (looks === marks.looks && !tr.docChanged)
            ? marks
            : { looks, shown: decorationsOf(tr.doc, looks) };
        },
      },
      props: { decorations: (state) => MARKS.getState(state)?.shown },
    }),
  ],
});
