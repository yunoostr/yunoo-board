import { useState } from "react";

interface Choice {
  readonly on: boolean;
  /** The bot's skills when the switch was pressed. */
  readonly list: string;
}

/**
 * What switches were just pressed to: each shows at once and holds until the bot's own list moves,
 * so it never flips back between the answer and the bot's event. Forgotten from then on, or a list
 * that came back to what it was would show a choice that no longer holds.
 */
export function useSwitchChoices<Key extends string>(
  /** The list a switch acts on, in one text. */
  listOf: (key: Key) => string | undefined,
) {
  const [choices, setChoices] = useState<ReadonlyMap<Key, Choice>>(new Map());
  const held = new Map([...choices].filter(([key, choice]) => choice.list === listOf(key)));
  if (held.size !== choices.size) setChoices(held);
  return {
    chosen: (key: Key) => held.get(key)?.on,
    choose: (key: Key, on: boolean) => {
      const list = listOf(key);
      if (list !== undefined) setChoices((all) => new Map(all).set(key, { on, list }));
    },
    /** The change was not saved. */
    forget: (key: Key) => setChoices((all) => new Map([...all].filter(([each]) => each !== key))),
  };
}
