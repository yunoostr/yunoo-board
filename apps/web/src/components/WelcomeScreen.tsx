import { useAtomSet } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import type { YunooAccessory } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { T, useGT } from "gt-react";
import { useRef, useState } from "react";

import { isElectron } from "~/env";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useEnvironmentBots } from "~/state/bots";
import { addEnvironmentRequestAtom } from "~/state/linkedThreadView";
import { Bouille } from "./bots/Bouille";
import { BrandMark } from "./bots/BrandMark";

const PILL =
  "h-10 rounded-full px-5 text-sm font-medium outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset";
const SEEN_KEY = "yunoo:welcome-seen";

// The four starter roles of the bot pages: web developer, reviewer, backend, team lead.
const TEMPLATES: ReadonlyArray<{ color: string; accessory: YunooAccessory }> = [
  { color: "#38a8f5", accessory: "headphones" },
  { color: "#8b5cf6", accessory: "glasses" },
  { color: "#3fb8a1", accessory: "hardhat" },
  { color: "#e9e4da", accessory: "glasses" },
];

/**
 * Shown once per client while the environment has no bot. Either button, or a first bot,
 * ends it; the flag lives in this browser only.
 */
export function WelcomeScreen() {
  const gt = useGT();
  const navigate = useNavigate();
  const { entries, loaded } = useEnvironmentBots();
  const [seen, setSeen] = useLocalStorage(SEEN_KEY, false, Schema.Boolean);
  // Storage can refuse the write (blocked site data, quota): the screen must still close.
  const [left, setLeft] = useState(false);
  const setAddRequested = useAtomSet(addEnvironmentRequestAtom);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const secondaryRef = useRef<HTMLButtonElement>(null);
  if (seen || left || !loaded || entries.length > 0) return null;

  const close = () => {
    setLeft(true);
    setSeen(true);
  };
  const leave = (to: "/bots/new" | "/settings/connections") => {
    close();
    if (to === "/settings/connections") setAddRequested(true);
    void navigate({ to });
  };

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => (open ? undefined : close())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="fixed inset-0 z-[100] bg-background" />
        <DialogPrimitive.Viewport className="fixed inset-0 z-[101] [-webkit-app-region:no-drag]">
          <DialogPrimitive.Popup
            aria-label={gt`Welcome to Yunoo`}
            initialFocus={primaryRef}
            // Base UI's guards let focus leave after the last button: wrap by hand at the ends.
            onKeyDown={(event) => {
              if (event.key !== "Tab") return;
              const wrapTo = event.shiftKey
                ? event.target === primaryRef.current && secondaryRef.current
                : event.target === secondaryRef.current && primaryRef.current;
              if (!wrapTo) return;
              event.preventDefault();
              wrapTo.focus();
            }}
            className="absolute inset-0 flex flex-col items-center justify-center bg-background px-6 text-center outline-hidden"
          >
            {isElectron ? (
              // oxlint-disable-next-line shadcn/no-unknown-classes -- drag-region is plain CSS in index.css.
              <div className="drag-region absolute inset-x-0 top-0 h-10" />
            ) : null}
            <h1 className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-5xl font-bold tracking-tighter text-foreground sm:text-6xl">
              <T>Welcome to</T>
              <span role="img" aria-label="Yunoo" className="inline-flex">
                <BrandMark size={64} />
              </span>
            </h1>
            <p className="mt-5 max-w-sm text-base text-muted-foreground">
              <T>
                Your bots code. You decide. Create a first bot, give it a job and hand it a task.
              </T>
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <button
                ref={primaryRef}
                type="button"
                className={`${PILL} bg-foreground text-background hover:bg-foreground/90`}
                onClick={() => leave("/bots/new")}
              >
                <T>Create my first bot</T>
              </button>
              <button
                ref={secondaryRef}
                type="button"
                className={`${PILL} border border-border text-foreground hover:bg-accent`}
                onClick={() => leave("/settings/connections")}
              >
                <T>Connect to a Yunoo server</T>
              </button>
            </div>
            <div className="mt-14 flex items-center gap-3 text-sm text-muted-foreground">
              <span className="flex -space-x-1" aria-hidden>
                {TEMPLATES.map(({ color, accessory }) => (
                  <Bouille
                    key={accessory}
                    color={color}
                    accessory={accessory}
                    state="idle"
                    size={30}
                    still
                  />
                ))}
              </span>
              <T>Four templates ready: web dev, reviewer, backend, team lead</T>
            </div>
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
