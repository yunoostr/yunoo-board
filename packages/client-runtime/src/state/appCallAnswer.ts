/** How long a tap aimed at what a card showed can still land on what took its place. */
const MOVING_MS = 600;
let movedAt = Number.NEGATIVE_INFINITY;

/** A card came, left or changed height: what is under the finger may not be what it aimed at. */
export const appCallCardMoved = () => {
  movedAt = performance.now();
};

/**
 * The answers of one card: a second tap sends nothing, before or after the first is accepted, and
 * neither does a tap while cards move. `send` says whether the answer was taken; one that was not
 * can be given again.
 */
export function appCallAnswers() {
  let given = false;
  return async (send: () => Promise<boolean>): Promise<boolean> => {
    if (given || performance.now() - movedAt < MOVING_MS) return false;
    given = true;
    try {
      given = await send();
    } catch (cause) {
      given = false;
      throw cause;
    } finally {
      // Where the screen says the failure beside the card, the card moves.
      if (!given) appCallCardMoved();
    }
    return given;
  };
}
