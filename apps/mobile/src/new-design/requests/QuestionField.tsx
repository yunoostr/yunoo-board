import type { ThreadUserInputQuestion } from "@yunoo/client-runtime/state/thread-requests";
import { useGT } from "gt-react-native";

import { QuestionAttachments } from "../../features/threads/QuestionAttachments";
import { useChatFieldText } from "../chat/ChatComposer";
import { ND } from "../metrics";
import type { QuestionFieldFrameProps } from "./QuestionFieldFrame";

const MAX_LINES = 4;

/** The message field while a bot asks: what is written here is the answer, with its files. */
export function QuestionField({
  requestId,
  question,
  questions,
  disabled,
  value,
  onChangeText,
  onInputFocusChange,
  ...frame
}: Omit<QuestionFieldFrameProps, "strip" | "input" | "onPick"> & {
  readonly requestId: string;
  readonly question: ThreadUserInputQuestion;
  readonly questions: ReadonlyArray<ThreadUserInputQuestion>;
  readonly disabled: boolean;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly onInputFocusChange: (focused: boolean) => void;
}) {
  const gt = useGT();
  const { fontSize, lineHeight } = useChatFieldText();
  const inset = Math.max(4, (ND.field - lineHeight) / 2);
  return (
    <QuestionAttachments
      requestId={requestId}
      question={question}
      questions={questions}
      disabled={disabled}
      value={value}
      onChangeText={onChangeText}
      onInputFocusChange={onInputFocusChange}
      chatField={{
        placeholder: gt`Your answer`,
        inputStyle: {
          fontSize,
          lineHeight,
          minHeight: ND.field,
          maxHeight: lineHeight * MAX_LINES + inset * 2,
          paddingTop: inset,
          paddingBottom: inset,
          paddingLeft: 18,
          paddingRight: 4,
        },
        frame,
      }}
    />
  );
}
