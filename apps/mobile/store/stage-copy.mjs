// What the staged bots say, in each language of the captures. All names and projects are made up.
const COLORS = {
  blue: "#38a8f5",
  teal: "#3fb8a1",
  orange: "#f08a3c",
  pink: "#e05a9c",
  violet: "#8b5cf6",
  green: "#6cbf5c",
  cream: "#e9e4da",
};

const DATE_PICKER = `export function clampYear(year: number): number {
  return Math.min(9999, Math.max(1000, year));
}
`;

const SHOP_FILES = {
  "README.md": "# pastry-shop\n\nOnline orders for a small bakery.\n",
  "src/DatePicker.tsx":
    "export function clampYear(year: number): number {\n  return Math.max(1000, year);\n}\n",
};
const API_FILES = { "README.md": "# atlas-api\n\nThe bakery's orders API.\n" };

// A command that never ends while the captures are taken, so its bot stays at work.
const HELD_MS = 6 * 60 * 60 * 1000;

const question = (text, header, recommended, other) => [
  {
    question: text,
    header,
    multiSelect: false,
    options: [
      { label: `${recommended.label} (Recommended)`, description: recommended.description },
      other,
    ],
  },
];

// The worktree's branch name comes from `claude -p --json-schema`: answer it for each task.
const branchTurns = (entries) =>
  entries.map(({ match, task }) => ({
    match: `"branch"[\\s\\S]*${match}`,
    json: {
      branch: task.title
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase(),
    },
  }));

function machines(t) {
  return [
    {
      label: "macbook",
      kind: "laptop",
      group: t.shopGroup,
      project: { title: "pastry-shop", files: SHOP_FILES },
      bots: [
        { name: "Milo", role: t.roles.front, color: COLORS.blue, accessory: "headphones" },
        { name: "Juno", role: t.roles.review, color: COLORS.pink, accessory: "glasses" },
        { name: "Kiki", role: t.roles.qa, color: COLORS.violet, accessory: "magnifier" },
        { name: "Otto", role: t.roles.data, color: COLORS.teal, accessory: "hardhat" },
        { name: "Lou", role: t.roles.design, color: COLORS.orange, accessory: "beret" },
      ],
      tasks: [
        { bot: "Otto", ...t.otto.task },
        { bot: "Kiki", ...t.kiki.task },
        { bot: "Juno", ...t.juno.task },
        { bot: "Milo", ...t.milo.task },
        { bot: null, ...t.readme.task },
      ],
      // A message in a bot's main chat, the screen a tap on the bot opens.
      chats: [
        { bot: "Milo", prompt: t.miloPlan.prompt },
        { bot: "Milo", prompt: t.miloChat.prompt },
      ],
      turns: [
        ...branchTurns([t.otto, t.kiki, t.juno, t.milo, t.readme]),
        { match: t.otto.match, steps: t.otto.steps },
        { match: t.kiki.match, steps: t.kiki.steps },
        { match: t.juno.match, steps: t.juno.steps },
        { match: t.milo.match, steps: t.milo.steps },
        { match: t.readme.match, steps: t.readme.steps },
        { match: t.miloPlan.match, steps: t.miloPlan.steps },
        { match: t.miloChat.match, steps: t.miloChat.steps },
      ],
    },
    {
      label: "vps",
      kind: "cloud",
      group: "API",
      project: { title: "atlas-api", files: API_FILES },
      bots: [
        { name: "Pip", role: t.roles.ops, color: COLORS.green, accessory: "hardhat" },
        { name: "Nova", role: t.roles.back, color: COLORS.cream, accessory: "glasses" },
      ],
      tasks: [
        { bot: "Pip", ...t.pip.task },
        { bot: "Nova", ...t.nova.task },
      ],
      turns: [
        ...branchTurns([t.pip, t.nova]),
        { match: t.pip.match, steps: t.pip.steps },
        { match: t.nova.match, steps: t.nova.steps },
      ],
    },
  ];
}

const en = {
  shopGroup: "Shop",
  roles: {
    front: "Front-end",
    review: "Code review",
    qa: "Tests",
    data: "Database",
    design: "Design",
    ops: "Servers",
    back: "Back-end",
  },
  milo: {
    match: "Year tab",
    task: {
      title: "Date picker years",
      prompt: "The Year tab of the date picker must stay between 1000 and 9999. Can you fix it?",
    },
    steps: [
      { text: "I read the ticket. I'm reproducing the bug on the Year tab first." },
      {
        bash: 'rg -n "clampYear" src',
        output: "src/DatePicker.tsx:1:export function clampYear(year: number): number {",
        ms: 900,
      },
      { text: "Found it: `clampYear` only bounds the low end. I'm fixing it and adding a test." },
      { write: "src/DatePicker.tsx", content: DATE_PICKER },
      { bash: "pnpm test DatePicker", description: "Run the date picker tests", ms: HELD_MS },
    ],
  },
  miloPlan: {
    match: "on your list today",
    prompt: "What's on your list today?",
    steps: [
      {
        text: "Two things in pastry-shop: the Year tab of the date picker, and my PR #42, which Juno reviewed and which waits for a decision.",
      },
    ],
  },
  miloChat: {
    match: "date picker going",
    prompt: "How is the date picker going?",
    steps: [
      {
        text: 'I found the bug: `clampYear` only bounds the low end, so the Year tab accepts year 0. The fix is in the thread "Date picker years", and its tests are running.',
      },
    ],
  },
  juno: {
    match: "PR #42",
    task: {
      title: "Review PR #42",
      prompt: "Review PR #42 before I merge it, especially the migration.",
    },
    steps: [
      {
        text: "I reviewed Milo's PR #42. My two comments are fixed and all 10 checks pass.",
      },
      {
        ask: question(
          "Merge PR #42?",
          "Merge",
          { label: "Yes, merge", description: "Squash and merge into main." },
          { label: "Not yet", description: "Leave the pull request open." },
        ),
      },
    ],
  },
  kiki: {
    match: "checkout e2e",
    task: { title: "Checkout e2e on Android", prompt: "The checkout e2e test fails on Android." },
    steps: [
      {
        text: "On Android the payment sheet opens after the 5 s timeout, so the test gives up too early.",
      },
      {
        ask: question(
          "Mock the payment sheet, or raise the timeout to 10 s?",
          "e2e",
          { label: "Mock the sheet", description: "Fast and stable." },
          { label: "Raise the timeout", description: "Keeps the real sheet." },
        ),
      },
    ],
  },
  otto: {
    match: "orders migration",
    task: { title: "Orders migration", prompt: "Run the orders migration on staging." },
    steps: [
      {
        bash: "pnpm db:migrate --env staging",
        output: "✓ 3 tables migrated in 1.2s",
        ms: 800,
      },
      { text: "The migration passed with no errors. 3 tables updated." },
    ],
  },
  readme: {
    match: "README badges",
    task: { title: "Update the README badges", prompt: "Update the README badges." },
    steps: [{ text: "Done: the build and coverage badges point to the new CI." }],
  },
  pip: {
    match: "API logs",
    task: { title: "Rotate the API logs", prompt: "Rotate the API logs every day." },
    steps: [
      { text: "logrotate now runs every night on /var/log/atlas. One thing left to choose:" },
      {
        ask: question(
          "Keep 14 days of logs?",
          "Logs",
          { label: "Yes, 14 days", description: "About 2 GB on this disk." },
          { label: "30 days", description: "About 4 GB." },
        ),
      },
    ],
  },
  nova: {
    match: "rate limit",
    task: { title: "Rate limit on /search", prompt: "Add a rate limit to /search." },
    steps: [
      { text: "I'm adding a sliding window of 60 requests per minute per key." },
      { bash: "pnpm test rate-limit", description: "Run the rate limit tests", ms: HELD_MS },
    ],
  },
};

const fr = {
  shopGroup: "Boutique",
  roles: {
    front: "Front-end",
    review: "Relecture",
    qa: "Tests",
    data: "Base de données",
    design: "Design",
    ops: "Serveurs",
    back: "Back-end",
  },
  milo: {
    match: "onglet Année",
    task: {
      title: "Années du sélecteur de date",
      prompt: "L'onglet Année du sélecteur de date doit rester entre 1000 et 9999. Tu corriges ?",
    },
    steps: [
      { text: "J'ai lu le ticket. Je commence par reproduire le bug sur l'onglet Année." },
      {
        bash: 'rg -n "clampYear" src',
        output: "src/DatePicker.tsx:1:export function clampYear(year: number): number {",
        ms: 900,
      },
      {
        text: "Trouvé : `clampYear` ne borne que le bas. Je corrige et j'ajoute un test.",
      },
      { write: "src/DatePicker.tsx", content: DATE_PICKER },
      { bash: "pnpm test DatePicker", description: "Lance les tests du sélecteur", ms: HELD_MS },
    ],
  },
  miloPlan: {
    match: "au programme aujourd'hui",
    prompt: "Qu'est-ce que tu as au programme aujourd'hui ?",
    steps: [
      {
        text: "Deux choses dans pastry-shop : l'onglet Année du sélecteur de date, et ma PR #42, que Juno a relue et qui attend une décision.",
      },
    ],
  },
  miloChat: {
    match: "sélecteur de date en est",
    prompt: "Où le sélecteur de date en est-il ?",
    steps: [
      {
        text: "J'ai trouvé le bug : `clampYear` ne borne que le bas, donc l'onglet Année accepte l'an 0. La correction se fait dans le fil « Années du sélecteur de date », et ses tests tournent.",
      },
    ],
  },
  juno: {
    match: "PR #42",
    task: {
      title: "Relire la PR #42",
      prompt: "Relis la PR #42 avant que je merge, surtout la migration.",
    },
    steps: [
      {
        text: "J'ai relu la PR #42 de Milo. Mes deux remarques sont corrigées et les 10 checks passent.",
      },
      {
        ask: question(
          "Je merge la PR #42 ?",
          "Merge",
          { label: "Oui, merge", description: "Fusion squash dans main." },
          { label: "Pas encore", description: "La PR reste ouverte." },
        ),
      },
    ],
  },
  kiki: {
    match: "e2e du paiement",
    task: {
      title: "e2e du paiement sur Android",
      prompt: "Le test e2e du paiement échoue sur Android.",
    },
    steps: [
      {
        text: "Sur Android, la feuille de paiement s'ouvre après le délai de 5 s : le test abandonne trop tôt.",
      },
      {
        ask: question(
          "Je simule la feuille de paiement, ou je passe le délai à 10 s ?",
          "e2e",
          { label: "Simuler la feuille", description: "Rapide et stable." },
          { label: "Passer à 10 s", description: "Garde la vraie feuille." },
        ),
      },
    ],
  },
  otto: {
    match: "migration des commandes",
    task: {
      title: "Migration des commandes",
      prompt: "Lance la migration des commandes sur staging.",
    },
    steps: [
      {
        bash: "pnpm db:migrate --env staging",
        output: "✓ 3 tables migrées en 1,2 s",
        ms: 800,
      },
      { text: "Migration passée, aucune erreur. 3 tables mises à jour." },
    ],
  },
  readme: {
    match: "badges du README",
    task: { title: "Badges du README", prompt: "Mets à jour les badges du README." },
    steps: [
      {
        text: "C'est fait : les badges du build et de la couverture pointent vers la nouvelle CI.",
      },
    ],
  },
  pip: {
    match: "logs de l'API",
    task: {
      title: "Rotation des logs de l'API",
      prompt: "Fais tourner les logs de l'API chaque jour.",
    },
    steps: [
      { text: "logrotate tourne chaque nuit sur /var/log/atlas. Il reste un choix :" },
      {
        ask: question(
          "Je garde 14 jours de logs ?",
          "Logs",
          { label: "Oui, 14 jours", description: "Environ 2 Go sur ce disque." },
          { label: "30 jours", description: "Environ 4 Go." },
        ),
      },
    ],
  },
  nova: {
    match: "limite de débit",
    task: {
      title: "Limite de débit sur /search",
      prompt: "Ajoute une limite de débit sur /search.",
    },
    steps: [
      { text: "J'ajoute une fenêtre glissante de 60 requêtes par minute et par clé." },
      { bash: "pnpm test rate-limit", description: "Lance les tests de la limite", ms: HELD_MS },
    ],
  },
};

export const STAGE_COPY = {
  en: { machines: machines(en) },
  fr: { machines: machines(fr) },
};
