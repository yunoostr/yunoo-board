import { useLayoutEffect, useState } from "react";

import { makeAnswerGuard } from "./answerGuard";

/** `buttons` names what is on screen to press. The guard starts anew each time it changes. */
export function useAnswerGuard(buttons: string) {
  const [guard] = useState(() => makeAnswerGuard());
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- times when the buttons changed on the screen, which only a commit tells
  useLayoutEffect(() => guard.show(buttons), [buttons, guard]);
  return (answer: () => void) => {
    if (guard.claim()) answer();
  };
}
