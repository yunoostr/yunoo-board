// What the staged bots say, in each language of the captures: the team of an app sold to customers.
// All names and projects are made up. Keep a message under 30 characters when the list of bots shows
// it: a longer one is cut on the phone.

const BOTS = [
  { id: "colette", name: "Colette", shape: "hand", color: "#e05a9c", accessory: "beret" },
  { id: "felix", name: "Felix", shape: "ears", color: "#f08a3c", accessory: "headphones" },
  { id: "nour", name: "Nour", shape: "cushion", color: "#3fb8a1", accessory: "glasses" },
  { id: "ines", name: "Ines", shape: "flower", color: "#8b5cf6", accessory: "magnifier" },
  { id: "marin", name: "Marin", shape: "drop", color: "#38a8f5", accessory: "pencil" },
  { id: "paul", name: "Paul", shape: "thumb", color: "#e5534b", accessory: "tag" },
  { id: "zoe", name: "Zoé", shape: "round", color: "#6cbf5c", accessory: "cap" },
];

const PROJECT = {
  title: "app",
  files: { "README.md": "# app\n\nThe app, its checkout and its subscriptions.\n" },
};

// A command that never ends while the captures are taken, so its bot stays at work.
export const HELD_MS = 6 * 60 * 60 * 1000;

const question = ({ text, header, answers }) => ({
  ask: [
    {
      question: text,
      header,
      multiSelect: false,
      options: answers.map(([label, description]) => ({ label, description })),
    },
  ],
});

/**
 * One server per scene, whose `moments` play in order: a message to a bot's main chat at `at`, its
 * `steps`, and the `turns` the bots then play on the message that says `on`. `live` ones play while
 * the app is open, as a bot looks done only for two minutes; `read` ones are no longer new.
 */
const scenes = (t) => ({
  team: {
    moments: [
      { bot: "marin", day: -1, at: "17:42", read: true, ...t.marin },
      { bot: "paul", at: "08:47", read: true, ...t.paul },
      { bot: "zoe", at: "09:05", read: true, ...t.zoe },
      { bot: "colette", at: "09:31", ...t.colette },
      { bot: "felix", at: "09:36", ...t.felix },
      { bot: "ines", live: true, ...t.ines },
      { bot: "nour", live: true, ...t.nour },
    ],
    automations: [
      { bot: "paul", trigger: { type: "time", time: "08:00", weekdays: [1] } },
      { bot: "colette", trigger: { type: "time", time: "10:00", weekdays: [5] } },
      { bot: "felix", trigger: { type: "time", time: "02:00" } },
      { bot: "nour", trigger: { type: "pullRequestOpened" } },
      { bot: "zoe", trigger: { type: "issueOpened" } },
      // The app has no monthly start: stage.mjs makes this interval end on the 1st, at 9:00.
      { bot: "marin", trigger: { type: "interval" } },
    ].map((automation) => ({ ...automation, name: t.automations[automation.bot] })),
    notes: { nour: t.notes.map((note, index) => [`2026-12-${NOTE_DAYS[index]}`, note]) },
  },
  work: {
    moments: [
      { bot: "colette", at: "09:12", read: true, ...t.who },
      { bot: "colette", at: "09:38", ...t.decide },
    ],
  },
  mail: { moments: t.exchanges.map(exchange) },
  /** For the iPad, which has no page for the messages between bots: they show in Zoé's chat. */
  handoff: { moments: [handoff(t.handoff)] },
  night: {
    statusBar: "06:58",
    pull: {
      number: 42,
      author: "Felix",
      reviewer: "Nour",
      opened: { day: -1, at: "23:10" },
      reviewed: { at: "06:31" },
      checks: ["Build", "Tests", "Types"],
      files: [
        { path: "src/checkout/pay.ts", additions: 96, deletions: 9 },
        { path: "src/checkout/PayButton.tsx", additions: 61, deletions: 12 },
        { path: "src/checkout/paymentKey.ts", additions: 27, deletions: 0 },
        { path: "migrations/add-payment-key.sql", additions: 8, deletions: 0 },
        { path: "src/checkout/pay.test.ts", additions: 46, deletions: 0 },
        { path: "src/checkout/retry.ts", additions: 16, deletions: 8 },
      ],
      ...t.pull,
    },
  },
});

const NOTE_DAYS = ["29", "22", "18", "15", "11", "08", "03"];

/** When each of the eight exchanges takes place, the oldest first. */
const EXCHANGE_TIMES = [
  { day: -1, at: "15:20" },
  { day: -1, at: "16:05" },
  { day: -1, at: "17:10" },
  { at: "08:10" },
  { at: "08:32" },
  { at: "08:55" },
  { at: "09:08" },
  { at: "09:26" },
];

const mail = (to, type, subject, rest) => ({
  tool: "send_to_bot",
  input: { to, type, subject, body: subject, ...rest },
});

/**
 * Zoé asks `to` for something. What the other says last goes back to it as the reply, then Zoé may
 * `thanks` it (three messages) or ask `more` (four). `held`: the other is still at work.
 */
const exchange = ({ to, subject, prompt, says, thanks, more, ends, held }, index) => {
  const inReplyTo = "<var:mail>";
  const [first, second] = says;
  return {
    bot: "zoe",
    ...EXCHANGE_TIMES[index],
    read: true,
    prompt,
    steps: [mail(to, "handoff", subject)],
    turns: [
      { on: subject, steps: [{ text: first }, ...(held ? [{ ...held, ms: HELD_MS }] : [])] },
      ...(held || thanks || more ? [] : [{ on: first, steps: [{ text: ends }] }]),
      ...(thanks
        ? [
            { on: first, steps: [mail(to, "reply", thanks, { inReplyTo }), { text: ends }] },
            { on: thanks, steps: [{ text: second }] },
          ]
        : []),
      ...(more
        ? [
            { on: first, steps: [mail(to, "question", more, { inReplyTo })] },
            { on: more, steps: [{ text: second }] },
            { on: second, steps: [{ text: ends }] },
          ]
        : []),
    ],
  };
};

/** Zoé has Felix fix something, then Nour check it. Each of them answers her. */
const handoff = ({ prompt, plan, build, built, check, checked, ends }) => {
  const reply = (text) => mail("Zoé", "reply", text, { inReplyTo: "<var:mail>" });
  return {
    bot: "zoe",
    at: "09:26",
    read: true,
    prompt,
    steps: [{ text: plan }, mail("Felix", "handoff", build)],
    turns: [
      { on: build, steps: [reply(built)] },
      { on: built, steps: [mail("Nour", "handoff", check)] },
      { on: check, steps: [reply(checked)] },
      { on: checked, steps: [{ text: ends }] },
    ],
  };
};

const stage = (t) => ({
  space: t.space,
  project: PROJECT,
  bots: BOTS.map((bot) => ({ ...bot, role: t.roles[bot.id] })),
  scenes: scenes(t),
  /** What tells capture.mjs that a screen has loaded. */
  shown: {
    automation: t.automations.paul,
    note: t.notes[0],
    question: t.decide.steps[0].text,
    exchange: t.exchanges.at(-1).subject,
    handoff: t.handoff.ends,
    pull: t.pull.title,
  },
});

const EN_QUESTION = question({
  text: "Ship version 2.4 to 1,200 customers?",
  header: "Release",
  answers: [
    ["Ship it", "It goes live now."],
    ["Wait for Monday", "It goes live at 9 am."],
  ],
});

const en = {
  space: "Product",
  roles: {
    zoe: "Team lead",
    felix: "Developer",
    nour: "Code review",
    ines: "Design",
    marin: "Writing",
    colette: "Releases",
    paul: "Hosting",
  },
  marin: {
    prompt: "Can you write the January changelog?",
    steps: [{ text: "The changelog is ready." }],
  },
  paul: {
    prompt: "What do the servers cost this month?",
    steps: [{ text: "The server bill is up 30%." }],
  },
  zoe: {
    prompt: "Can you hand out the work for version 2.4?",
    steps: [{ text: "Everyone has a task." }],
  },
  colette: {
    prompt: "Is version 2.4 ready?",
    steps: [{ text: "Ship 2.4 to 1,200 customers?" }, EN_QUESTION],
  },
  who: {
    prompt: "What’s in version 2.4?",
    steps: [{ text: "A payment fix, a new pricing page and CSV export." }],
  },
  decide: {
    prompt: "Get the release ready.",
    steps: [
      { text: "It’s ready. Nour read the release notes, and every test passes." },
      EN_QUESTION,
    ],
  },
  felix: {
    prompt: "Where is the payment fix?",
    steps: [
      { text: "The fix is up, with a test." },
      { bash: "pnpm test", description: "Test the checkout", ms: HELD_MS },
    ],
  },
  ines: {
    prompt: "Can you draw a new pricing page?",
    steps: [{ text: "Three layouts to compare." }],
  },
  nour: {
    prompt: "Can you check the payment fix?",
    steps: [{ text: "All good. Ready to merge." }],
  },
  automations: {
    paul: "Check the server bill",
    colette: "Weekly release notes",
    felix: "Run every test",
    nour: "Review new pull requests",
    zoe: "Sort new issues",
    marin: "Monthly summary",
  },
  handoff: {
    prompt: "A customer was charged twice at checkout.",
    plan: "Felix fixes it, Nour reviews it.",
    build: "Charge a card only once.",
    built: "It’s up, with a test.",
    check: "Can you check the payment fix?",
    checked: "All good. Ready to merge.",
    ends: "The fix is ready. You can merge it.",
  },
  exchanges: [
    {
      to: "Ines",
      subject: "Screenshots for the store",
      prompt: "The store still shows the old app.",
      says: ["Six new ones, all ready to upload."],
      ends: "The store has its screenshots.",
    },
    {
      to: "Felix",
      subject: "CSV export",
      prompt: "Customers want to download their invoices.",
      says: ["The export is up.", "Yes, with one line per invoice."],
      more: "Does it open in a spreadsheet?",
      ends: "Customers can download their invoices.",
    },
    {
      to: "Paul",
      subject: "The server bill is up 30%",
      prompt: "Why do the servers cost more this month?",
      says: ["A test server was left on. I turned it off."],
      ends: "Paul turned off a test server.",
    },
    {
      to: "Marin",
      subject: "The January changelog",
      prompt: "Who writes the January changelog?",
      says: ["Here it is, in one page.", "The January changelog is ready."],
      thanks: "Short and clear, thank you.",
      ends: "Marin wrote the changelog.",
    },
    {
      to: "Nour",
      subject: "Read the release notes",
      prompt: "Can someone read the release notes?",
      says: ["No mistake left in them."],
      ends: "Nour read the release notes.",
    },
    {
      to: "Colette",
      subject: "Tell customers about 2.4",
      prompt: "Do our customers know about the new version?",
      says: ["I’m getting the email ready."],
      held: { bash: "pnpm release:email", description: "Prepare the email" },
    },
    {
      to: "Ines",
      subject: "A new pricing page",
      prompt: "Nobody understands our prices.",
      says: ["I drew three of them.", "Three layouts to compare."],
      thanks: "They look great, thank you.",
      ends: "Ines drew three layouts.",
    },
    {
      to: "Felix",
      subject: "Double charge at checkout",
      prompt: "A customer was charged twice.",
      says: ["The fix is up, with a test.", "Yes, it never pays again by itself."],
      more: "Does it hold when the network drops?",
      ends: "The payment fix is ready.",
    },
  ],
  notes: [
    "Never deploy on a Friday",
    "Amounts are stored in cents",
    "Every fix comes with a test",
    "Ines picks the colors",
    "No release on public holidays",
    "Short sentences in the changelog",
    "Say “customer”, not “user”",
  ],
  pull: {
    title: "Charge a card only once",
    body: [
      "Two taps on “Pay” could charge the same card twice. Not anymore.",
      "",
      "- each payment has its own key",
      "- a second tap does nothing",
      "- the button waits for the answer",
      "- a lost connection is safe to retry",
      "- a test covers each case",
      "",
      "Nour tapped twice, cut the network and tried again: one charge each time.",
    ].join("\n"),
    commits: ["Give each payment its own key", "Make the button wait"],
  },
};

const FR_QUESTION = question({
  text: "Livrer la 2.4 à 1 200 clients ?",
  header: "Version",
  answers: [
    ["Livrer", "Elle part maintenant."],
    ["Attendre lundi", "Elle part à 9 h."],
  ],
});

const fr = {
  space: "Produit",
  roles: {
    zoe: "Cheffe d’équipe",
    felix: "Développeur",
    nour: "Relecture",
    ines: "Design",
    marin: "Textes",
    colette: "Mises en ligne",
    paul: "Hébergement",
  },
  marin: {
    prompt: "Tu peux écrire les nouveautés de janvier ?",
    steps: [{ text: "Les nouveautés sont prêtes." }],
  },
  paul: {
    prompt: "Combien coûtent les serveurs ce mois-ci ?",
    steps: [{ text: "La facture monte de 30 %." }],
  },
  zoe: {
    prompt: "Tu peux répartir le travail pour la version 2.4 ?",
    steps: [{ text: "Chacun a sa tâche." }],
  },
  colette: {
    prompt: "La version 2.4 est prête ?",
    steps: [{ text: "Je livre la 2.4 aux clients ?" }, FR_QUESTION],
  },
  who: {
    prompt: "Qu’y a-t-il dans la version 2.4 ?",
    steps: [{ text: "Un correctif de paiement, une page de tarifs et l’export CSV." }],
  },
  decide: {
    prompt: "Prépare la mise en ligne.",
    steps: [
      { text: "Elle est prête. Nour a relu les notes de version, et tous les tests passent." },
      FR_QUESTION,
    ],
  },
  felix: {
    prompt: "Où en est le correctif du paiement ?",
    steps: [
      { text: "C’est corrigé, avec un test." },
      { bash: "pnpm test", description: "Teste le paiement", ms: HELD_MS },
    ],
  },
  ines: {
    prompt: "Tu peux dessiner une nouvelle page de tarifs ?",
    steps: [{ text: "Trois maquettes à comparer." }],
  },
  nour: {
    prompt: "Tu peux vérifier le correctif du paiement ?",
    steps: [{ text: "Tout est bon. On peut fusionner." }],
  },
  automations: {
    paul: "Vérifier la facture des serveurs",
    colette: "Notes de version de la semaine",
    felix: "Lancer tous les tests",
    nour: "Relire les pull requests",
    zoe: "Trier les tickets",
    marin: "Bilan du mois",
  },
  handoff: {
    prompt: "Un client a été débité deux fois.",
    plan: "Felix corrige, Nour relit.",
    build: "Ne débite la carte qu’une fois.",
    built: "C’est prêt, avec un test.",
    check: "Tu peux vérifier le correctif ?",
    checked: "Tout est bon. On peut fusionner.",
    ends: "Le correctif est prêt. Vous pouvez le fusionner.",
  },
  exchanges: [
    {
      to: "Ines",
      subject: "Les captures pour le store",
      prompt: "Le store montre encore l’ancienne app.",
      says: ["Six nouvelles, prêtes à envoyer."],
      ends: "Le store a ses captures.",
    },
    {
      to: "Felix",
      subject: "L’export CSV",
      prompt: "Les clients veulent télécharger leurs factures.",
      says: ["Il est en place.", "Oui, avec une ligne par facture."],
      more: "Il s’ouvre dans un tableur ?",
      ends: "Les clients peuvent télécharger leurs factures.",
    },
    {
      to: "Paul",
      subject: "La facture des serveurs : +30 %",
      prompt: "Pourquoi les serveurs coûtent plus cher ce mois-ci ?",
      says: ["Un serveur de test tournait encore. Je l’ai coupé."],
      ends: "Paul a coupé un serveur de test.",
    },
    {
      to: "Marin",
      subject: "Les nouveautés de janvier",
      prompt: "Qui écrit les nouveautés de janvier ?",
      says: ["Les voici, en une page.", "Les nouveautés de janvier sont prêtes."],
      thanks: "Courtes et claires, merci.",
      ends: "Marin a écrit les nouveautés.",
    },
    {
      to: "Nour",
      subject: "Relire les notes de version",
      prompt: "Quelqu’un peut relire les notes de version ?",
      says: ["Il n’y a plus de faute."],
      ends: "Nour a relu les notes de version.",
    },
    {
      to: "Colette",
      subject: "Annoncer la 2.4 aux clients",
      prompt: "Nos clients sont au courant de la nouvelle version ?",
      says: ["Je prépare l’e-mail."],
      held: { bash: "pnpm release:email", description: "Prépare l’e-mail" },
    },
    {
      to: "Ines",
      subject: "Une nouvelle page de tarifs",
      prompt: "Personne ne comprend nos prix.",
      says: ["J’en ai dessiné trois.", "Trois maquettes à comparer."],
      thanks: "Elles sont très belles, merci.",
      ends: "Ines a dessiné trois maquettes.",
    },
    {
      to: "Felix",
      subject: "Double débit au paiement",
      prompt: "Un client a été débité deux fois.",
      says: ["C’est corrigé, avec un test.", "Oui, rien n’est payé une seconde fois."],
      more: "Ça tient si le réseau coupe ?",
      ends: "Le correctif du paiement est prêt.",
    },
  ],
  notes: [
    "Ne jamais déployer le vendredi",
    "Les montants sont en centimes",
    "Chaque correctif a son test",
    "Ines choisit les couleurs",
    "Rien en production les jours fériés",
    "Nouveautés : des phrases courtes",
    "Dire « client », pas « utilisateur »",
  ],
  pull: {
    title: "Un seul débit par paiement",
    body: [
      "Deux appuis sur « Payer » pouvaient débiter la carte deux fois. C’est fini.",
      "",
      "- chaque paiement a sa propre clé",
      "- un second appui ne fait rien",
      "- le bouton attend la réponse",
      "- on peut réessayer après une coupure",
      "- un test couvre chaque cas",
      "",
      "Nour a payé deux fois de suite : un seul débit.",
    ].join("\n"),
    commits: ["Donne une clé à chaque paiement", "Fait attendre le bouton"],
  },
};

export const STAGE_COPY = { en: stage(en), fr: stage(fr) };
