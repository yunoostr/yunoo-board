// oxlint-disable yunoo/no-untranslated-copy -- sample bots and chats, written here in each language the demo speaks, like content a server sends
import type {
  AutomationGraph,
  AutomationStep,
  YUNOO_COLORS,
  YunooAccessory,
} from "@yunoo/contracts";

/** The languages the demo environment speaks. Others read the English content. */
export type DemoLocale = "en" | "fr";

export interface DemoBotContent {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly color: (typeof YUNOO_COLORS)[number];
  readonly accessory: YunooAccessory;
  readonly projects: ReadonlyArray<string>;
  readonly instructions: string;
}

export interface DemoQuestionOption {
  readonly label: string;
  readonly description: string;
  /** What the bot says once this option is picked. */
  readonly reply: string;
}

export type DemoStep =
  | { readonly kind: "user"; readonly text: string }
  | { readonly kind: "assistant"; readonly text: string }
  | {
      readonly kind: "files";
      readonly files: ReadonlyArray<{
        readonly path: string;
        readonly additions: number;
        readonly deletions: number;
      }>;
    }
  | { readonly kind: "command"; readonly command: string; readonly output: string }
  | {
      readonly kind: "question";
      readonly header: string;
      readonly question: string;
      readonly options: ReadonlyArray<DemoQuestionOption>;
    }
  | {
      readonly kind: "approval";
      readonly command: string;
      readonly reason: string;
      /** What the command prints once approved. */
      readonly output: string;
      readonly approvedReply: string;
      readonly declinedReply: string;
    };

export interface DemoThreadContent {
  readonly id: string;
  readonly botId: string;
  readonly projectId: string;
  readonly title: string;
  readonly minutesAgo: number;
  readonly steps: ReadonlyArray<DemoStep>;
  readonly pullRequest?: {
    readonly number: number;
    readonly branch: string;
    readonly additions: number;
    readonly deletions: number;
    readonly changedFiles: number;
    readonly body: string;
    readonly commit: string;
    readonly checks: ReadonlyArray<string>;
    /** What the bot says once the user merged it. */
    readonly mergedReply: string;
  };
}

export interface DemoAutomationContent {
  readonly id: string;
  readonly name: string;
  readonly trigger: {
    readonly type: "time";
    readonly time: string;
    /** 0 is Sunday. */
    readonly weekdays: ReadonlyArray<number>;
  };
  readonly steps: ReadonlyArray<
    Extract<AutomationStep, { readonly type: "bot" | "condition" | "notify" | "approval" }>
  >;
  readonly links: AutomationGraph["links"];
}

export interface DemoContent {
  readonly environmentLabel: string;
  readonly projects: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly groups: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly botIds: ReadonlyArray<string>;
  }>;
  readonly bots: ReadonlyArray<DemoBotContent>;
  readonly threads: ReadonlyArray<DemoThreadContent>;
  readonly automations: ReadonlyArray<DemoAutomationContent>;
  /** The bot's answer to a new task, before it starts. */
  readonly taskReply: (input: { readonly botName: string }) => string;
  /** The bot's answer to a message in a thread it already works in. */
  readonly followUpReply: string;
  /** The first message of a bot's main chat, the one a tap on the bot opens. */
  readonly mainChatGreeting: (input: { readonly botName: string; readonly role: string }) => string;
}

const PROJECTS = { storefront: "demo-storefront", api: "demo-orders-api" } as const;

const EN: DemoContent = {
  environmentLabel: "Demo",
  projects: [
    { id: PROJECTS.storefront, title: "Storefront" },
    { id: PROJECTS.api, title: "Orders API" },
  ],
  groups: [
    { id: "product", name: "Product", botIds: ["pixel", "forge"] },
    { id: "quality", name: "Quality", botIds: ["scout", "lens"] },
    { id: "docs", name: "Docs", botIds: ["plume"] },
  ],
  bots: [
    {
      id: "atlas",
      name: "Atlas",
      role: "Team lead",
      color: "#e9e4da",
      accessory: "glasses",
      projects: [PROJECTS.storefront, PROJECTS.api],
      instructions:
        "You lead the team. Split each goal into tasks the other bots can finish alone, and follow them until they are merged.",
    },
    {
      id: "pixel",
      name: "Pixel",
      role: "Front-end developer",
      color: "#38a8f5",
      accessory: "headphones",
      projects: [PROJECTS.storefront],
      instructions:
        "You build the storefront's screens. Use the theme tokens, never raw colors, and check every change in light and dark mode.",
    },
    {
      id: "forge",
      name: "Forge",
      role: "Back-end and API",
      color: "#3fb8a1",
      accessory: "hardhat",
      projects: [PROJECTS.api],
      instructions:
        "You own the orders API. Every endpoint change comes with a test, and every schema change with a migration.",
    },
    {
      id: "scout",
      name: "Scout",
      role: "Bug hunter",
      color: "#8b5cf6",
      accessory: "magnifier",
      projects: [PROJECTS.storefront, PROJECTS.api],
      instructions:
        "You track down bugs. Reproduce first, explain the cause in one sentence, then propose the smallest fix.",
    },
    {
      id: "lens",
      name: "Lens",
      role: "Code reviewer",
      color: "#e05a9c",
      accessory: "glasses",
      projects: [PROJECTS.storefront, PROJECTS.api],
      instructions:
        "You review pull requests. Point at the lines that matter, say why, and suggest the fix.",
    },
    {
      id: "plume",
      name: "Plume",
      role: "Docs and release notes",
      color: "#f08a3c",
      accessory: "beret",
      projects: [PROJECTS.storefront, PROJECTS.api],
      instructions:
        "You write the docs and the release notes. Short sentences, plain words, one idea per line.",
    },
  ],
  threads: [
    {
      id: "demo-thread-release-plan",
      botId: "atlas",
      projectId: PROJECTS.storefront,
      title: "Plan the 2.5 release",
      minutesAgo: 12,
      steps: [
        {
          kind: "user",
          text: "Split the goals of the 2.5 release between the team.",
        },
        {
          kind: "assistant",
          text: [
            "I split 2.5 into four tasks, one per bot:",
            "",
            "- **Scout**: the flaky login test first, so the next merges stay green",
            "- **Forge**: cursor pagination on `GET /orders`",
            "- **Pixel**: dark mode on the checkout page",
            "- **Plume**: the release notes, once the three pull requests are merged",
            "",
            "Scout and Forge each wait for a decision from you in the Inbox.",
          ].join("\n"),
        },
      ],
    },
    {
      id: "demo-thread-dark-mode",
      botId: "pixel",
      projectId: PROJECTS.storefront,
      title: "Dark mode on the checkout page",
      minutesAgo: 95,
      steps: [
        {
          kind: "user",
          text: "The checkout page ignores dark mode. Can you fix it and open a pull request?",
        },
        {
          kind: "assistant",
          text: "On it. The checkout uses hard-coded colors instead of the theme tokens, so it stays light whatever the system says.",
        },
        {
          kind: "files",
          files: [
            { path: "src/checkout/CheckoutPage.tsx", additions: 24, deletions: 18 },
            { path: "src/checkout/PaymentForm.tsx", additions: 12, deletions: 9 },
            { path: "src/theme/tokens.ts", additions: 6, deletions: 0 },
          ],
        },
        {
          kind: "assistant",
          text: [
            "Done. The checkout page now follows the system theme.",
            "",
            "**What changed**",
            "- Replaced the hard-coded hex colors with theme tokens",
            "- Added `surface-raised` and `border-subtle` tokens for the payment card",
            "- Checked contrast: every text and background pair passes WCAG AA",
            "",
            "```tsx",
            '<Card className="bg-surface-raised border-border-subtle">',
            "  <PaymentForm />",
            "</Card>",
            "```",
            "",
            "Pull request #42 is open and its checks are green.",
          ].join("\n"),
        },
      ],
      pullRequest: {
        number: 42,
        branch: "pixel/checkout-dark-mode",
        additions: 42,
        deletions: 27,
        changedFiles: 3,
        body: [
          "The checkout page now follows the system theme.",
          "",
          "- Hard-coded hex colors are replaced with theme tokens",
          "- `surface-raised` and `border-subtle` are new, for the payment card",
          "- Every text and background pair passes WCAG AA",
        ].join("\n"),
        commit: "feat(checkout): follow the system theme",
        checks: ["Lint", "Unit tests", "Preview build"],
        mergedReply: [
          "Merged: #42 is on `main`, and its branch is deleted.",
          "",
          "The checkout page follows the system theme from the next release.",
        ].join("\n"),
      },
    },
    {
      id: "demo-thread-orders-pagination",
      botId: "forge",
      projectId: PROJECTS.api,
      title: "Paginate GET /orders",
      minutesAgo: 40,
      steps: [
        {
          kind: "user",
          text: "GET /orders times out for the biggest shops. Add cursor pagination, 50 orders per page.",
        },
        {
          kind: "files",
          files: [
            { path: "src/routes/orders.ts", additions: 38, deletions: 6 },
            { path: "migrations/0042_orders_created_at_index.sql", additions: 3, deletions: 0 },
            { path: "test/orders.test.ts", additions: 51, deletions: 2 },
          ],
        },
        {
          kind: "assistant",
          text: [
            "The endpoint now takes `cursor` and `limit` and answers with a `nextCursor`:",
            "",
            "```ts",
            "const page = await db.orders.findMany({",
            "  where: { shopId, createdAt: { lt: cursor } },",
            '  orderBy: { createdAt: "desc" },',
            "  take: limit + 1,",
            "});",
            "```",
            "",
            "The query needs an index on `(shop_id, created_at)`, so I wrote migration 0042. I need to apply it to run the tests.",
          ].join("\n"),
        },
        {
          kind: "approval",
          command: "pnpm db:migrate",
          reason:
            "Run pnpm db:migrate, which applies migration 0042 to the local database before the order tests.",
          output: [
            "> orders-api@3.1.0 db:migrate",
            "Applying 0042_orders_created_at_index.sql ... done (38 ms)",
            "Database is up to date.",
          ].join("\n"),
          approvedReply: [
            "Migration applied, and the 18 order tests pass.",
            "",
            "- A page of 50 orders loads in **40 ms** on the biggest shop, down from 6 s",
            "- Clients ask for the next page with the `nextCursor` of the previous answer",
            "",
            "The change is ready for review.",
          ].join("\n"),
          declinedReply:
            "Understood, I won't touch the database. The code and migration 0042 are ready: run `pnpm db:migrate` yourself when it suits you, and the tests will pass.",
        },
      ],
    },
    {
      id: "demo-thread-flaky-login",
      botId: "scout",
      projectId: PROJECTS.storefront,
      title: "Flaky login test",
      minutesAgo: 25,
      steps: [
        {
          kind: "user",
          text: "login.spec.ts fails about once in ten runs on CI. Can you find out why?",
        },
        {
          kind: "command",
          command: "pnpm test login.spec.ts --repeat 50",
          output: [
            "✓ shows an error for a wrong password (47/50)",
            "✗ redirects to the account page after sign-in (3/50)",
            "  Timed out after 5000 ms waiting for /account",
            "",
            "Tests: 3 failed, 47 passed, 50 total",
          ].join("\n"),
        },
        {
          kind: "assistant",
          text: "Found it: the sign-in handler redirects before it writes the session cookie. When the redirect wins the race, the account page sees no session and sends the user back to the login page.",
        },
        {
          kind: "question",
          header: "Fix",
          question: "How should I fix the race?",
          options: [
            {
              label: "Fix the app",
              description:
                "Write the cookie before redirecting, so real users never hit the loop either.",
              reply: [
                "Fixed in the app: the sign-in handler now awaits the cookie before it redirects.",
                "",
                "- `src/auth/signIn.ts`: 1 line moved, 1 `await` added",
                "- 50 runs out of 50 pass now",
                "",
                "This also explains the two support tickets about being logged out right after signing in.",
              ].join("\n"),
            },
            {
              label: "Fix the test",
              description: "Make the test wait for the session cookie before it checks the page.",
              reply: [
                "The test now waits for the session cookie before it checks the redirect, and 50 runs out of 50 pass.",
                "",
                "Real users can still hit the loop on a slow connection: tell me if you want the app fixed too.",
              ].join("\n"),
            },
          ],
        },
      ],
    },
    {
      id: "demo-thread-coupon-review",
      botId: "lens",
      projectId: PROJECTS.storefront,
      title: "Review the coupon pull request",
      minutesAgo: 180,
      steps: [
        { kind: "user", text: "Can you review #39, the new coupon codes?" },
        {
          kind: "assistant",
          text: [
            "I read the 6 files of #39. It works, with two things to fix before merging:",
            "",
            "1. **Rounding**: `applyCoupon` rounds each line, so a 15% coupon on three items can be off by a cent. Round the total once instead.",
            "2. **Expired codes**: the expiry check uses the server's time zone. Compare UTC dates.",
            "",
            "Nice touch: the error messages say which rule the code broke. I left the two comments on the pull request.",
          ].join("\n"),
        },
      ],
    },
    {
      id: "demo-thread-release-notes",
      botId: "plume",
      projectId: PROJECTS.storefront,
      title: "Release notes for 2.4",
      minutesAgo: 300,
      steps: [
        { kind: "user", text: "Draft the release notes for 2.4 from the merged pull requests." },
        {
          kind: "assistant",
          text: [
            "## Storefront 2.4",
            "",
            "### New",
            "- Saved carts follow you from your phone to your computer",
            "- Coupon codes at checkout",
            "",
            "### Fixed",
            "- The orders list loads in under a second, even for large shops",
            "- The login page no longer loops after a password reset",
            "",
            "Shall I add it to the changelog?",
          ].join("\n"),
        },
      ],
    },
  ],
  automations: [
    {
      id: "demo-automation-tests",
      name: "Morning test run",
      trigger: { type: "time", time: "08:00", weekdays: [1, 2, 3, 4, 5] },
      steps: [
        {
          id: "run",
          title: "Run every test",
          type: "bot",
          bot: "scout",
          brief: [
            {
              text: "Run the whole test suite of the storefront and the orders API, and say which tests fail.",
            },
          ],
          answers: [{ key: "failures", label: "Failing tests", kind: "number" }],
        },
        {
          id: "failed",
          title: "Did a test fail?",
          type: "condition",
          rules: [
            {
              left: [{ ref: { step: "run", path: ["answers", "failures"] } }],
              operator: "greaterThan",
              right: [{ text: "0" }],
            },
          ],
        },
        {
          id: "tell",
          title: "Tell me",
          type: "notify",
          message: [{ text: "Some tests fail this morning. Scout says which in its thread." }],
        },
      ],
      links: [
        { from: "trigger", to: "run" },
        { from: "run", to: "failed" },
        { from: "failed", to: "tell", branch: "yes" },
      ],
    },
    {
      id: "demo-automation-release-notes",
      name: "Friday release notes",
      trigger: { type: "time", time: "16:00", weekdays: [5] },
      steps: [
        {
          id: "draft",
          title: "Draft the notes",
          type: "bot",
          bot: "plume",
          brief: [{ text: "Draft the release notes from the pull requests merged this week." }],
        },
        {
          id: "approve",
          title: "Ask me",
          type: "approval",
          question: [{ text: "Publish the release notes of the week?" }],
        },
        {
          id: "publish",
          title: "Publish them",
          type: "bot",
          bot: "plume",
          brief: [{ text: "Add the release notes to the changelog." }],
        },
      ],
      links: [
        { from: "trigger", to: "draft" },
        { from: "draft", to: "approve" },
        { from: "approve", to: "publish", branch: "yes" },
      ],
    },
  ],
  taskReply: ({ botName }) =>
    [
      `Got it. Here is how I'll go about it:`,
      "",
      "1. Read the code involved and reproduce the current behaviour",
      "2. Write a test that shows what should change",
      "3. Make the change and open a pull request",
      "",
      `This is a demo environment, so ${botName} stops here. On your own machine, the bot would now do the work and report back in this thread.`,
    ].join("\n"),
  followUpReply: [
    "Noted, I'll take it into account for the rest of this task.",
    "",
    "This is a demo environment: on your own machine, the bot would now act on your message.",
  ].join("\n"),
  mainChatGreeting: ({ botName, role }) =>
    [
      `Hi, I'm **${botName}** (${role.toLowerCase()}). This is my chat: ask me anything, or give me a task and I'll start a thread for it.`,
      "",
      "Tap my name at the top for my threads and what waits for you.",
    ].join("\n"),
};

const FR: DemoContent = {
  environmentLabel: "Démo",
  projects: [
    { id: PROJECTS.storefront, title: "Boutique" },
    { id: PROJECTS.api, title: "API commandes" },
  ],
  groups: [
    { id: "product", name: "Produit", botIds: ["pixel", "forge"] },
    { id: "quality", name: "Qualité", botIds: ["scout", "lens"] },
    { id: "docs", name: "Docs", botIds: ["plume"] },
  ],
  bots: [
    {
      id: "atlas",
      name: "Atlas",
      role: "Chef d'équipe",
      color: "#e9e4da",
      accessory: "glasses",
      projects: [PROJECTS.storefront, PROJECTS.api],
      instructions:
        "Tu mènes l'équipe. Découpe chaque objectif en tâches que les autres bots peuvent finir seuls, et suis-les jusqu'à la fusion.",
    },
    {
      id: "pixel",
      name: "Pixel",
      role: "Développeur front-end",
      color: "#38a8f5",
      accessory: "headphones",
      projects: [PROJECTS.storefront],
      instructions:
        "Tu construis les écrans de la boutique. Utilise les tokens du thème, jamais de couleurs en dur, et vérifie chaque changement en mode clair et sombre.",
    },
    {
      id: "forge",
      name: "Forge",
      role: "Back-end et API",
      color: "#3fb8a1",
      accessory: "hardhat",
      projects: [PROJECTS.api],
      instructions:
        "Tu tiens l'API des commandes. Chaque changement d'endpoint vient avec un test, chaque changement de schéma avec une migration.",
    },
    {
      id: "scout",
      name: "Scout",
      role: "Chasseur de bugs",
      color: "#8b5cf6",
      accessory: "magnifier",
      projects: [PROJECTS.storefront, PROJECTS.api],
      instructions:
        "Tu traques les bugs. Reproduis d'abord, explique la cause en une phrase, puis propose le plus petit correctif.",
    },
    {
      id: "lens",
      name: "Lens",
      role: "Relecteur de code",
      color: "#e05a9c",
      accessory: "glasses",
      projects: [PROJECTS.storefront, PROJECTS.api],
      instructions:
        "Tu relis les pull requests. Montre les lignes qui comptent, dis pourquoi, et propose le correctif.",
    },
    {
      id: "plume",
      name: "Plume",
      role: "Docs et notes de version",
      color: "#f08a3c",
      accessory: "beret",
      projects: [PROJECTS.storefront, PROJECTS.api],
      instructions:
        "Tu écris la documentation et les notes de version. Phrases courtes, mots simples, une idée par ligne.",
    },
  ],
  threads: [
    {
      id: "demo-thread-release-plan",
      botId: "atlas",
      projectId: PROJECTS.storefront,
      title: "Préparer la version 2.5",
      minutesAgo: 12,
      steps: [
        {
          kind: "user",
          text: "Répartis les objectifs de la version 2.5 entre les membres de l'équipe.",
        },
        {
          kind: "assistant",
          text: [
            "J'ai découpé la 2.5 en quatre tâches, une par bot :",
            "",
            "- **Scout** : d'abord le test de connexion instable, pour que les prochaines fusions restent au vert",
            "- **Forge** : la pagination par curseur sur `GET /orders`",
            "- **Pixel** : le mode sombre sur la page de paiement",
            "- **Plume** : les notes de version, une fois les trois pull requests fusionnées",
            "",
            "Scout et Forge attendent chacun une décision de votre part dans l'Inbox.",
          ].join("\n"),
        },
      ],
    },
    {
      id: "demo-thread-dark-mode",
      botId: "pixel",
      projectId: PROJECTS.storefront,
      title: "Mode sombre sur la page de paiement",
      minutesAgo: 95,
      steps: [
        {
          kind: "user",
          text: "La page de paiement ignore le mode sombre. Tu peux corriger ça et ouvrir une pull request ?",
        },
        {
          kind: "assistant",
          text: "Je m'en occupe. La page de paiement utilise des couleurs en dur au lieu des tokens du thème : elle reste claire quel que soit le réglage du système.",
        },
        {
          kind: "files",
          files: [
            { path: "src/checkout/CheckoutPage.tsx", additions: 24, deletions: 18 },
            { path: "src/checkout/PaymentForm.tsx", additions: 12, deletions: 9 },
            { path: "src/theme/tokens.ts", additions: 6, deletions: 0 },
          ],
        },
        {
          kind: "assistant",
          text: [
            "C'est fait : la page de paiement suit maintenant le thème du système.",
            "",
            "**Ce qui change**",
            "- Les couleurs en dur sont remplacées par les tokens du thème",
            "- Deux tokens ajoutés pour la carte de paiement : `surface-raised` et `border-subtle`",
            "- Contraste vérifié : chaque paire texte et fond passe le niveau WCAG AA",
            "",
            "```tsx",
            '<Card className="bg-surface-raised border-border-subtle">',
            "  <PaymentForm />",
            "</Card>",
            "```",
            "",
            "La pull request #42 est ouverte et ses vérifications sont au vert.",
          ].join("\n"),
        },
      ],
      pullRequest: {
        number: 42,
        branch: "pixel/checkout-dark-mode",
        additions: 42,
        deletions: 27,
        changedFiles: 3,
        body: [
          "La page de paiement suit maintenant le thème du système.",
          "",
          "- Les couleurs en dur sont remplacées par les tokens du thème",
          "- `surface-raised` et `border-subtle` sont nouveaux, pour la carte de paiement",
          "- Chaque couple texte et fond respecte WCAG AA",
        ].join("\n"),
        commit: "feat(checkout): follow the system theme",
        checks: ["Lint", "Tests unitaires", "Build d'aperçu"],
        mergedReply: [
          "Fusionnée : #42 est sur `main`, et sa branche est supprimée.",
          "",
          "La page de paiement suit le thème du système dès la prochaine version.",
        ].join("\n"),
      },
    },
    {
      id: "demo-thread-orders-pagination",
      botId: "forge",
      projectId: PROJECTS.api,
      title: "Paginer GET /orders",
      minutesAgo: 40,
      steps: [
        {
          kind: "user",
          text: "GET /orders expire pour les plus grosses boutiques. Ajoute une pagination par curseur, 50 commandes par page.",
        },
        {
          kind: "files",
          files: [
            { path: "src/routes/orders.ts", additions: 38, deletions: 6 },
            { path: "migrations/0042_orders_created_at_index.sql", additions: 3, deletions: 0 },
            { path: "test/orders.test.ts", additions: 51, deletions: 2 },
          ],
        },
        {
          kind: "assistant",
          text: [
            "L'endpoint prend maintenant `cursor` et `limit`, et répond avec un `nextCursor` :",
            "",
            "```ts",
            "const page = await db.orders.findMany({",
            "  where: { shopId, createdAt: { lt: cursor } },",
            '  orderBy: { createdAt: "desc" },',
            "  take: limit + 1,",
            "});",
            "```",
            "",
            "La requête a besoin d'un index sur `(shop_id, created_at)` : j'ai écrit la migration 0042. Je dois l'appliquer pour lancer les tests.",
          ].join("\n"),
        },
        {
          kind: "approval",
          command: "pnpm db:migrate",
          reason:
            "Lancer pnpm db:migrate, qui applique la migration 0042 à la base locale avant les tests des commandes.",
          output: [
            "> orders-api@3.1.0 db:migrate",
            "Applying 0042_orders_created_at_index.sql ... done (38 ms)",
            "Database is up to date.",
          ].join("\n"),
          approvedReply: [
            "Migration appliquée, et les 18 tests des commandes passent.",
            "",
            "- Une page de 50 commandes se charge en **40 ms** sur la plus grosse boutique, contre 6 s avant",
            "- Les clients demandent la page suivante avec le `nextCursor` de la réponse précédente",
            "",
            "Le changement est prêt pour la relecture.",
          ].join("\n"),
          declinedReply:
            "Entendu, je ne touche pas à la base. Le code et la migration 0042 sont prêts : lancez `pnpm db:migrate` vous-même quand cela vous arrange, et les tests passeront.",
        },
      ],
    },
    {
      id: "demo-thread-flaky-login",
      botId: "scout",
      projectId: PROJECTS.storefront,
      title: "Test de connexion instable",
      minutesAgo: 25,
      steps: [
        {
          kind: "user",
          text: "login.spec.ts échoue environ une fois sur dix en CI. Tu peux trouver pourquoi ?",
        },
        {
          kind: "command",
          command: "pnpm test login.spec.ts --repeat 50",
          output: [
            "✓ shows an error for a wrong password (47/50)",
            "✗ redirects to the account page after sign-in (3/50)",
            "  Timed out after 5000 ms waiting for /account",
            "",
            "Tests: 3 failed, 47 passed, 50 total",
          ].join("\n"),
        },
        {
          kind: "assistant",
          text: "Trouvé : la connexion redirige avant d'écrire le cookie de session. Quand la redirection gagne la course, la page du compte ne voit pas de session et renvoie vers la page de connexion.",
        },
        {
          kind: "question",
          header: "Correctif",
          question: "Comment voulez-vous corriger cette course ?",
          options: [
            {
              label: "Corriger l'app",
              description:
                "Écrire le cookie avant de rediriger : les vrais utilisateurs ne verront plus la boucle non plus.",
              reply: [
                "Corrigé dans l'app : la connexion attend maintenant le cookie avant de rediriger.",
                "",
                "- `src/auth/signIn.ts` : 1 ligne déplacée, 1 `await` ajouté",
                "- 50 essais sur 50 passent",
                "",
                "Cela explique aussi les deux tickets du support sur des déconnexions juste après la connexion.",
              ].join("\n"),
            },
            {
              label: "Corriger le test",
              description: "Faire attendre le cookie de session au test avant de vérifier la page.",
              reply: [
                "Le test attend maintenant le cookie de session avant de vérifier la redirection, et 50 essais sur 50 passent.",
                "",
                "Les vrais utilisateurs peuvent encore voir la boucle sur une connexion lente : dites-moi si vous voulez aussi corriger l'app.",
              ].join("\n"),
            },
          ],
        },
      ],
    },
    {
      id: "demo-thread-coupon-review",
      botId: "lens",
      projectId: PROJECTS.storefront,
      title: "Relire la pull request des coupons",
      minutesAgo: 180,
      steps: [
        { kind: "user", text: "Tu peux relire la #39, les nouveaux codes promo ?" },
        {
          kind: "assistant",
          text: [
            "J'ai lu les 6 fichiers de la #39. Ça marche, avec deux points à corriger avant de fusionner :",
            "",
            "1. **Arrondis** : `applyCoupon` arrondit chaque ligne, donc un coupon de 15 % sur trois articles peut se tromper d'un centime. Arrondissez le total une seule fois.",
            "2. **Codes expirés** : la date d'expiration est comparée dans le fuseau du serveur. Comparez des dates UTC.",
            "",
            "Bon point : les messages d'erreur disent quelle règle le code a enfreinte. J'ai laissé les deux commentaires sur la pull request.",
          ].join("\n"),
        },
      ],
    },
    {
      id: "demo-thread-release-notes",
      botId: "plume",
      projectId: PROJECTS.storefront,
      title: "Notes de version 2.4",
      minutesAgo: 300,
      steps: [
        {
          kind: "user",
          text: "Prépare les notes de version de la 2.4 à partir des pull requests fusionnées.",
        },
        {
          kind: "assistant",
          text: [
            "## Boutique 2.4",
            "",
            "### Nouveau",
            "- Les paniers enregistrés vous suivent du téléphone à l'ordinateur",
            "- Codes promo au paiement",
            "",
            "### Corrigé",
            "- La liste des commandes se charge en moins d'une seconde, même pour les grosses boutiques",
            "- La page de connexion ne boucle plus après un changement de mot de passe",
            "",
            "Je l'ajoute au changelog ?",
          ].join("\n"),
        },
      ],
    },
  ],
  automations: [
    {
      id: "demo-automation-tests",
      name: "Tests du matin",
      trigger: { type: "time", time: "08:00", weekdays: [1, 2, 3, 4, 5] },
      steps: [
        {
          id: "run",
          title: "Lancer tous les tests",
          type: "bot",
          bot: "scout",
          brief: [
            {
              text: "Lance tous les tests de la boutique et de l'API des commandes, et dis lesquels échouent.",
            },
          ],
          answers: [{ key: "failures", label: "Tests en échec", kind: "number" }],
        },
        {
          id: "failed",
          title: "Un test a échoué ?",
          type: "condition",
          rules: [
            {
              left: [{ ref: { step: "run", path: ["answers", "failures"] } }],
              operator: "greaterThan",
              right: [{ text: "0" }],
            },
          ],
        },
        {
          id: "tell",
          title: "Me prévenir",
          type: "notify",
          message: [{ text: "Des tests échouent ce matin. Scout dit lesquels dans son fil." }],
        },
      ],
      links: [
        { from: "trigger", to: "run" },
        { from: "run", to: "failed" },
        { from: "failed", to: "tell", branch: "yes" },
      ],
    },
    {
      id: "demo-automation-release-notes",
      name: "Notes de version du vendredi",
      trigger: { type: "time", time: "16:00", weekdays: [5] },
      steps: [
        {
          id: "draft",
          title: "Rédiger les notes",
          type: "bot",
          bot: "plume",
          brief: [
            {
              text: "Rédige les notes de version à partir des pull requests fusionnées cette semaine.",
            },
          ],
        },
        {
          id: "approve",
          title: "Me demander",
          type: "approval",
          question: [{ text: "Publier les notes de version de la semaine ?" }],
        },
        {
          id: "publish",
          title: "Les publier",
          type: "bot",
          bot: "plume",
          brief: [{ text: "Ajoute les notes de version au journal des changements." }],
        },
      ],
      links: [
        { from: "trigger", to: "draft" },
        { from: "draft", to: "approve" },
        { from: "approve", to: "publish", branch: "yes" },
      ],
    },
  ],
  taskReply: ({ botName }) =>
    [
      "Bien reçu. Voici comment je vais m'y prendre :",
      "",
      "1. Lire le code concerné et reproduire le comportement actuel",
      "2. Écrire un test qui montre ce qui doit changer",
      "3. Faire le changement et ouvrir une pull request",
      "",
      `Ceci est un environnement de démonstration : ${botName} s'arrête là. Sur votre machine, le bot ferait maintenant le travail et vous répondrait dans ce fil.`,
    ].join("\n"),
  followUpReply: [
    "C'est noté, j'en tiens compte pour la suite de cette tâche.",
    "",
    "Ceci est un environnement de démonstration : sur votre machine, le bot agirait maintenant sur votre message.",
  ].join("\n"),
  mainChatGreeting: ({ botName, role }) =>
    [
      `Bonjour, je suis **${botName}** (${role.toLowerCase()}). Ceci est mon chat : posez-moi une question, ou confiez-moi une tâche et j'ouvrirai un fil pour elle.`,
      "",
      "Touchez mon nom, en haut, pour voir mes fils et ce qui vous attend.",
    ].join("\n"),
};

export function demoContent(locale: DemoLocale): DemoContent {
  return locale === "fr" ? FR : EN;
}
