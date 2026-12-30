import { DESIGN_FONTS } from "@yunoo/shared/designFonts";
import { T, useGT } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";

import { importedByFace } from "../../fonts/importedFonts";
import type { PreparedDrawing } from "../exportDrawing";
import { codeText, LONGEST_COPY } from "./codeOf";
import type { CodeLanguage } from "./codeText";
import type { DesignCode } from "./codeTree";

/** Names that are the same in every language. */
const LANGUAGES: ReadonlyArray<{ readonly id: CodeLanguage; readonly name: string }> = [
  { id: "html", name: "HTML" },
  { id: "jsx", name: "React" },
];

export function CodeLanguageField({
  language,
  onChange,
}: {
  readonly language: CodeLanguage;
  readonly onChange: (next: CodeLanguage) => void;
}) {
  const gt = useGT();
  return (
    <ToggleGroup
      aria-label={gt({ context: "of the code of a drawing: HTML or React" })`Language`}
      className="w-full *:flex-1"
      value={[language]}
      onValueChange={([next]) => {
        const chosen = LANGUAGES.find(({ id }) => id === next);
        if (chosen !== undefined) onChange(chosen.id);
      }}
    >
      {LANGUAGES.map(({ id, name }) => (
        <Toggle key={id} value={id}>
          {name}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

/** `code` is null while the drawing is measured, or when it cannot be written. */
export function CopyCode({
  code,
  isCurrent,
  language,
  name,
}: {
  readonly code: DesignCode | null;
  /** False while it is that of the drawing before a change. */
  readonly isCurrent: boolean;
  readonly language: CodeLanguage;
  readonly name: string;
}) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    onError: () => {
      toastManager.add({ type: "error", title: gt`The code could not be copied` });
    },
  });
  const text = code === null ? null : codeText(code, language, name);
  const isTooLong = text !== null && text.length > LONGEST_COPY;
  return (
    <>
      {isTooLong ? (
        <p className="text-xs">
          <T>This code is too long to copy. Export it as a file.</T>
        </p>
      ) : null}
      <Button
        disabled={text === null || isTooLong || !isCurrent}
        onClick={() => {
          if (text !== null) copyToClipboard(text);
        }}
      >
        {isCopied ? <CheckIcon /> : <CopyIcon />}
        {isCopied ? gt`Copied` : gt`Copy code`}
      </Button>
      <p role="status" className="sr-only">
        {isCopied ? gt`Code copied` : null}
      </p>
    </>
  );
}

const nameOfFace = (face: string) =>
  importedByFace(face)?.font.name ?? DESIGN_FONTS.find((font) => font.face === face)?.name ?? face;

/** What the code does with the width of a page, and what it leaves to that page. */
export function CodeNotes({
  codes,
  drawings,
}: {
  readonly codes: ReadonlyArray<DesignCode | null>;
  readonly drawings: ReadonlyArray<PreparedDrawing>;
}) {
  const gt = useGT();
  const written = codes.filter((code) => code !== null);
  const fonts = new Set(
    drawings.flatMap(({ fonts: { used } }) => used.map(({ family }) => nameOfFace(family))),
  );
  const notes = [
    written.some(({ isFluid }) => !isFluid)
      ? gt`This code keeps the size of the drawing on every screen. To follow the width of a page, use a frame with an automatic layout.`
      : written.some(({ hasFixedParts }) => hasFixedParts)
        ? gt`This code follows the width of a page, but some of what is inside keeps its width. On a narrow screen, it may go past the edge.`
        : null,
    fonts.size === 0
      ? null
      : gt`The code names its fonts but does not hold them: ${{ names: [...fonts].join(", ") }}. Add them to your page.`,
  ].filter((note) => note !== null);
  return (
    <>
      {codes.length === written.length ? null : (
        <p role="alert" className="text-xs">
          <T>This holds something that cannot be written as code. Export an image instead.</T>
        </p>
      )}
      {notes.map((note) => (
        <p key={note} className="wrap-anywhere text-muted-foreground text-xs">
          {note}
        </p>
      ))}
    </>
  );
}
