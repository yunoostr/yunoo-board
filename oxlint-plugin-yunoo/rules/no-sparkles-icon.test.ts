import { describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("yunoo/no-sparkles-icon", {
  filename: "apps/web/src/components/chat/Example.tsx",
});

describe("yunoo/no-sparkles-icon", () => {
  rule.valid(
    "allows icons that name the action",
    `
      import { BotIcon, ShieldCheckIcon } from "~/icons";
      import AiBrain01 from "@hugeicons/core-free-icons/AiBrain01Icon";
      import Airplane01 from "@hugeicons/core-free-icons/Airplane01Icon";
      import IconRobot from "@tabler/icons-react-native/IconRobot";

      const icon = <SymbolView name={{ ios: "puzzlepiece", android: "extension" }} />;
    `,
  );

  rule.valid(
    "allows copy and identifiers that mention sparkles",
    `
      const NIGHTLY_SPARKLES = [];
      const label = "Add some sparkles to the release notes";
    `,
  );

  rule.invalid("reports Lucide sparkles icons", `import { SparklesIcon } from "lucide-react";`);

  rule.invalid("reports the app's sparkles icons", `import { SparklesIcon } from "~/icons";`);

  rule.invalid(
    "reports Hugeicons sparkles by name",
    `import { SparklesIcon } from "@hugeicons/core-free-icons";`,
  );

  rule.invalid(
    "reports Hugeicons sparkles deep imports",
    `import Sparkles from "@hugeicons/core-free-icons/SparklesIcon";`,
  );

  rule.invalid(
    "reports Hugeicons drawings that hide a sparkle behind another name",
    `import Chat from "@hugeicons/core-free-icons/AiChat01Icon";`,
  );

  rule.invalid(
    "reports Tabler sparkles deep imports",
    `import IconSparkles from "@tabler/icons-react-native/IconSparkles";`,
  );

  rule.invalid("reports SF Symbol sparkles names", `const icon = <SymbolView name="sparkles" />;`);
});
