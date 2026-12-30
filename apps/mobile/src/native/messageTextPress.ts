import { createContext } from "react";

/**
 * Set around the text of a message whose long press opens the message's menu. The text then cannot
 * be selected, since the platform's own long press would start a selection under that menu.
 */
export interface MessageTextPress {
  readonly onLongPress: () => void;
  /** Opens the menu from a tap. */
  readonly openMenu: () => void;
  /** Android opens a link's own menu before the long press reaches the message. */
  readonly onLinkMenu: () => void;
}

export const MessageTextPressContext = createContext<MessageTextPress | null>(null);
