import type { ApprovalTextPart } from "@yunoo/client-runtime/state/thread-requests";
import { View } from "react-native";

import { NdText } from "../NdText";
import { exactLines, unbrokenPieces } from "./exactLines";

/** Past this many pieces a line would take too long to lay out: it then wraps like any text. */
const MAX_PIECES = 400;

const said = (line: ReadonlyArray<ApprovalTextPart>) => line.map(({ text }) => text).join("");

function Piece({ part }: { readonly part: ApprovalTextPart }) {
  return (
    <NdText
      size="secondary"
      className={part.named ? "bg-nd-attention font-mono text-black" : "font-mono"}
    >
      {part.text}
    </NdText>
  );
}

function Line({ line }: { readonly line: ReadonlyArray<ApprovalTextPart> }) {
  const pieces = unbrokenPieces(line);
  if (pieces.length > MAX_PIECES) {
    return (
      <NdText size="secondary" className="min-w-0 flex-1 font-mono">
        {line.map((part, index) =>
          part.named ? (
            // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
            <NdText key={index} size="secondary" className="font-mono text-nd-attention">
              {part.text}
            </NdText>
          ) : (
            part.text
          ),
        )}
      </NdText>
    );
  }
  return (
    <View className="min-w-0 flex-1 flex-row flex-wrap">
      {/* An empty line of the text is a line too. */}
      {pieces.length === 0 ? <Piece part={{ text: " " }} /> : null}
      {pieces.map((part, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- pieces never reorder and two may read alike
        <Piece key={index} part={part} />
      ))}
    </View>
  );
}

/**
 * The text a request lets through, whole and as it is: every line, numbered in the order it runs.
 * A row only ends between two words, or after a « / » in a long path.
 */
export function ExactText(props: { readonly text: string }) {
  const lines = exactLines(props.text);
  const numbered = lines.length > 1;
  return (
    <View className="gap-1.5">
      {lines.map((line, index) => (
        <View
          // oxlint-disable-next-line react/no-array-index-key -- lines never reorder and two may read alike
          key={index}
          accessible
          accessibilityLabel={numbered ? `${index + 1}. ${said(line)}` : said(line)}
          className="flex-row"
        >
          {numbered ? (
            <NdText
              size="secondary"
              className="shrink-0 pr-2.5 font-mono text-nd-muted"
              style={{ minWidth: 28 }}
            >
              {index + 1}
            </NdText>
          ) : null}
          <Line line={line} />
        </View>
      ))}
    </View>
  );
}
