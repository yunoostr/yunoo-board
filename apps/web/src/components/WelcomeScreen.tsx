import { useNavigate } from "@tanstack/react-router";
import type { YunooAccessory } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";

import { isElectron } from "~/env";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { usePrimaryBots } from "~/state/bots";
import { Bouille } from "./bots/Bouille";
import { BrandMark } from "./bots/BrandMark";

const PILL =
  "h-10 rounded-full px-5 text-sm font-medium outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset";
const SEEN_KEY = "yunoo:welcome-seen";

// The four starter roles of the bot pages: web developer, reviewer, backend, designer.
const TEMPLATES: ReadonlyArray<{ color: string; accessory: YunooAccessory }> = [
  { color: "#38a8f5", accessory: "headphones" },
  { color: "#8b5cf6", accessory: "glasses" },
  { color: "#3fb8a1", accessory: "hardhat" },
  { color: "#e05a9c", accessory: "beret" },
];

/**
 * Shown once per client while the environment has no bot. Either button, or a first bot,
 * ends it; the flag lives in this browser only.
 */
export function WelcomeScreen() {
  const gt = useGT();
  const navigate = useNavigate();
  const { bots, loaded } = usePrimaryBots();
  const [seen, setSeen] = useLocalStorage(SEEN_KEY, false, Schema.Boolean);
  if (seen || !loaded || bots.length > 0) return null;

  const leave = (to: "/bots/new" | "/settings/connections") => {
    setSeen(true);
    void navigate(to === "/bots/new" ? { to } : { to, search: { add: true } });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={gt`Welcome to yunoo`}
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-background px-6 text-center"
    >
      {isElectron ? (
        // oxlint-disable-next-line shadcn/no-unknown-classes -- drag-region is plain CSS in index.css.
        <div className="drag-region absolute inset-x-0 top-0 h-10" />
      ) : null}
      <h1 className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-5xl font-bold tracking-tighter text-foreground sm:text-6xl">
        <T>Welcome to</T>
        <BrandMark size={64} />
        yunoo
      </h1>
      <p className="mt-5 max-w-sm text-base text-muted-foreground">
        <T>Your bots code. You decide. Create a first bot, give it a job and hand it a task.</T>
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <button
          type="button"
          className={`${PILL} bg-foreground text-background hover:bg-foreground/90`}
          onClick={() => leave("/bots/new")}
        >
          <T>Create my first bot</T>
        </button>
        <button
          type="button"
          className={`${PILL} border border-border text-foreground hover:bg-accent`}
          onClick={() => leave("/settings/connections")}
        >
          <T>Connect to a yunoo server</T>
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
        <T>Four templates ready: web dev, reviewer, backend, design</T>
      </div>
    </div>
  );
}
