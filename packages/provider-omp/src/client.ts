import { ProviderDriverKind } from "@yunoo/contracts";
import { defineProviderClient } from "@yunoo/provider-core/client";

import { OmpSettings } from "./settings.ts";

const API_KEY_DESCRIPTION = "Optional. OhMyPi also uses the accounts saved by `omp login`.";
const apiKeyField = (name: string, label: string) => ({
  name,
  label,
  description: API_KEY_DESCRIPTION,
  placeholder: "Paste API key",
  sensitive: true,
});

// Glyph from assets/icon.svg in https://github.com/can1357/oh-my-pi (MIT). Its pi is near-white,
// so it takes the theme's text color; the orange plug keeps its own.
const GLYPH =
  "M12 8H108A2 2 0 0 1 110 10V18A2 2 0 0 1 108 20H12A2 2 0 0 1 10 18V10A2 2 0 0 1 12 8ZM27 20H35A2 2 0 0 1 37 22V80A2 2 0 0 1 35 82H27A2 2 0 0 1 25 80V22A2 2 0 0 1 27 20ZM77 20H85A2 2 0 0 1 87 22V63A2 2 0 0 1 85 65H77A2 2 0 0 1 75 63V22A2 2 0 0 1 77 20Z";
const PLUG =
  "M74 55H88A3 3 0 0 1 91 58V68A3 3 0 0 1 88 71H74A3 3 0 0 1 71 68V58A3 3 0 0 1 74 55ZM16 14A2 2 0 1 0 20 14A2 2 0 1 0 16 14ZM100 14A2 2 0 1 0 104 14A2 2 0 1 0 100 14Z";
const PINS =
  "M77 59H78A1 1 0 0 1 79 60V66A1 1 0 0 1 78 67H77A1 1 0 0 1 76 66V60A1 1 0 0 1 77 59ZM83 59H84A1 1 0 0 1 85 60V66A1 1 0 0 1 84 67H83A1 1 0 0 1 82 66V60A1 1 0 0 1 83 59Z";
const orange = { light: "#F97316", dark: "#F97316" };
const pin = { light: "#0D0D0D", dark: "#0D0D0D" };

export const ompClient = defineProviderClient({
  driverKind: ProviderDriverKind.make("omp"),
  label: "OhMyPi",
  featured: false,
  settingsSchema: OmpSettings,
  environmentFields: [
    apiKeyField("ANTHROPIC_API_KEY", "Anthropic API key"),
    apiKeyField("OPENAI_API_KEY", "OpenAI API key"),
    apiKeyField("GEMINI_API_KEY", "Gemini API key"),
    apiKeyField("OPENROUTER_API_KEY", "OpenRouter API key"),
  ],
  icon: {
    // Square around the glyph's 100 x 74 box.
    viewBox: "10 -5 100 100",
    fill: { light: "#0F0F0F", dark: "#F5F5F5" },
    paths: [{ d: GLYPH }, { d: PLUG, fill: orange }, { d: PINS, fill: pin }],
  },
});
