import { createContext } from "react";

/** Whether what a thread waits for is asked over its message field, and so not in its timeline. */
export const AsksBelowContext = createContext(false);
