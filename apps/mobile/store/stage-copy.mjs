// What the staged bots say, in each language of the captures: the team of the website, in a pottery
// studio. All names and projects are made up. Keep a message under 30 characters when the list of
// bots shows it: a longer one is cut on the phone.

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
  title: "pottery-studio",
  files: { "README.md": "# pottery-studio\n\nThe website of a small pottery studio.\n" },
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
      checks: ["Build", "Tests", "Links"],
      files: [
        { path: "src/pages/evening-class.astro", additions: 96, deletions: 9 },
        { path: "src/forms/booking.ts", additions: 61, deletions: 12 },
        { path: "src/forms/waiting-list.ts", additions: 27, deletions: 0 },
        { path: "src/emails/booking.html", additions: 8, deletions: 0 },
        { path: "src/forms/booking.test.ts", additions: 46, deletions: 0 },
        { path: "src/styles/form.css", additions: 16, deletions: 8 },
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

/** Zoé has Felix build something, then Nour check it. Each of them answers her. */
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
  text: "Send the announcement to 42 people?",
  header: "Email",
  answers: [
    ["Send it", "It goes out now."],
    ["Wait for Monday", "It goes out at 9 am."],
  ],
});

const en = {
  space: "Pottery studio",
  roles: {
    zoe: "Team lead",
    felix: "Developer",
    nour: "Code review",
    ines: "Design",
    marin: "Writing",
    colette: "Newsletter",
    paul: "Supplies",
  },
  marin: {
    prompt: "Can you write the January letter?",
    steps: [{ text: "The January letter is ready." }],
  },
  paul: {
    prompt: "Do we have enough clay for next week?",
    steps: [{ text: "The clay arrives on Monday." }],
  },
  zoe: {
    prompt: "Can you hand out the work for the evening class?",
    steps: [{ text: "Everyone has a task." }],
  },
  colette: {
    prompt: "Is the announcement ready?",
    steps: [{ text: "Send it to 42 people?" }, EN_QUESTION],
  },
  who: {
    prompt: "Who’s on the evening class?",
    steps: [{ text: "Marin writes the text, and Ines draws the poster." }],
  },
  decide: {
    prompt: "Get the evening class announcement ready.",
    steps: [{ text: "It’s ready. Nour read it through, and the poster is attached." }, EN_QUESTION],
  },
  felix: {
    prompt: "Where is the sign-up page?",
    steps: [
      { text: "The sign-up page is up." },
      { bash: "pnpm test", description: "Test the sign-up form", ms: HELD_MS },
    ],
  },
  ines: {
    prompt: "Can you draw a poster for the evening class?",
    steps: [{ text: "Three posters to compare." }],
  },
  nour: {
    prompt: "Can you check the sign-up page?",
    steps: [{ text: "All good. Ready to merge." }],
  },
  automations: {
    paul: "Order the clay",
    colette: "Weekly letter",
    felix: "Check the site links",
    nour: "Review new pull requests",
    zoe: "Sort new issues",
    marin: "Monthly summary",
  },
  handoff: {
    prompt: "We need a sign-up page for the evening class.",
    plan: "Felix builds it, Nour reviews it.",
    build: "Add a sign-up page for the evening class.",
    built: "The sign-up page is up.",
    check: "Can you check the sign-up page?",
    checked: "All good. Ready to merge.",
    ends: "The page is ready. You can merge it.",
  },
  exchanges: [
    {
      to: "Ines",
      subject: "Photos of the new kiln",
      prompt: "Can we show the new kiln on the site?",
      says: ["Six photos, all ready for the site."],
      ends: "The kiln has its photos.",
    },
    {
      to: "Felix",
      subject: "Prices on the website",
      prompt: "The prices on the website are last year’s.",
      says: ["The new prices are up.", "Yes, tax is always included."],
      more: "Do they include tax?",
      ends: "The prices are right again.",
    },
    {
      to: "Paul",
      subject: "40 kg of clay for Monday",
      prompt: "We need 40 kg of clay for Monday.",
      says: ["The clay arrives on Monday."],
      ends: "Paul ordered the clay.",
    },
    {
      to: "Marin",
      subject: "The January letter",
      prompt: "Who writes the January letter?",
      says: ["Here is the letter, in one page.", "The January letter is ready."],
      thanks: "Short and clear, thank you.",
      ends: "Marin wrote the letter.",
    },
    {
      to: "Nour",
      subject: "Read the announcement",
      prompt: "Can someone read the announcement?",
      says: ["No mistake left in it."],
      ends: "Nour read the announcement.",
    },
    {
      to: "Colette",
      subject: "Tell the 42 subscribers",
      prompt: "Can we tell the subscribers?",
      says: ["I’m getting the email ready."],
      held: { bash: "pnpm newsletter", description: "Prepare the email" },
    },
    {
      to: "Ines",
      subject: "A poster for the evening class",
      prompt: "We need a poster for the evening class.",
      says: ["I drew three of them.", "Three posters to compare."],
      thanks: "They look great, thank you.",
      ends: "Ines drew three posters.",
    },
    {
      to: "Felix",
      subject: "Sign-up page for the evening class",
      prompt: "We need a sign-up page for the evening class.",
      says: ["The sign-up page is up.", "Yes, then it opens a waiting list."],
      more: "Does it close when the class is full?",
      ends: "The sign-up page is ready.",
    },
  ],
  notes: [
    "Prices always include tax",
    "Photos stay under 400 KB",
    "Ten seats per class",
    "Ines picks the photos",
    "No class on public holidays",
    "Short sentences on the site",
    "Say “clay”, not “mud”",
  ],
  pull: {
    title: "Evening class sign-up page",
    body: [
      "A page to book a seat in the evening class, with the seats left.",
      "",
      "- the form closes when the class is full",
      "- an email confirms the booking",
      "- a waiting list opens after ten seats",
      "- people can cancel from the email",
      "- it reads well on a phone",
      "",
      "Nour booked a seat, cancelled it, and filled the class to try the waiting list.",
    ].join("\n"),
    commits: ["Add the evening class page", "Show the seats left"],
  },
};

const FR_QUESTION = question({
  text: "Envoyer l’annonce à 42 personnes ?",
  header: "E-mail",
  answers: [
    ["Envoyer", "Elle part maintenant."],
    ["Attendre lundi", "Elle part à 9 h."],
  ],
});

const fr = {
  space: "Poterie",
  roles: {
    zoe: "Cheffe d’équipe",
    felix: "Développeur",
    nour: "Relecture",
    ines: "Design",
    marin: "Textes",
    colette: "Lettre et annonces",
    paul: "Achats",
  },
  marin: {
    prompt: "Tu peux écrire la lettre de janvier ?",
    steps: [{ text: "La lettre de janvier est prête." }],
  },
  paul: {
    prompt: "On a assez d’argile pour la semaine prochaine ?",
    steps: [{ text: "L’argile arrive lundi." }],
  },
  zoe: {
    prompt: "Tu peux répartir le travail pour le cours du soir ?",
    steps: [{ text: "Chacun a sa tâche." }],
  },
  colette: {
    prompt: "L’annonce est prête ?",
    steps: [{ text: "Je l’envoie à 42 personnes ?" }, FR_QUESTION],
  },
  who: {
    prompt: "Qui s’occupe du cours du soir ?",
    steps: [{ text: "Marin écrit le texte, et Ines dessine l’affiche." }],
  },
  decide: {
    prompt: "Prépare l’annonce du cours du soir.",
    steps: [{ text: "Elle est prête. Nour l’a relue, et l’affiche est jointe." }, FR_QUESTION],
  },
  felix: {
    prompt: "Où en est la page d’inscription ?",
    steps: [
      { text: "La page est en ligne." },
      { bash: "pnpm test", description: "Teste le formulaire", ms: HELD_MS },
    ],
  },
  ines: {
    prompt: "Tu peux dessiner une affiche pour le cours du soir ?",
    steps: [{ text: "Trois affiches à comparer." }],
  },
  nour: {
    prompt: "Tu peux vérifier la page d’inscription ?",
    steps: [{ text: "Tout est bon. On peut fusionner." }],
  },
  automations: {
    paul: "Commander l’argile",
    colette: "Lettre de la semaine",
    felix: "Vérifier les liens du site",
    nour: "Relire les pull requests",
    zoe: "Trier les tickets",
    marin: "Bilan du mois",
  },
  handoff: {
    prompt: "Il nous faut une page d’inscription pour le cours du soir.",
    plan: "Felix la code, Nour la relit.",
    build: "Ajoute une page d’inscription au cours du soir.",
    built: "La page est en ligne.",
    check: "Tu peux vérifier la page d’inscription ?",
    checked: "Tout est bon. On peut fusionner.",
    ends: "La page est prête. Vous pouvez la fusionner.",
  },
  exchanges: [
    {
      to: "Ines",
      subject: "Photos du nouveau four",
      prompt: "On peut montrer le nouveau four sur le site ?",
      says: ["Six photos, prêtes pour le site."],
      ends: "Le four a ses photos.",
    },
    {
      to: "Felix",
      subject: "Les tarifs sur le site",
      prompt: "Les tarifs du site datent de l’an dernier.",
      says: ["Les nouveaux tarifs sont en ligne.", "Oui, toujours TTC."],
      more: "Ils sont bien TTC ?",
      ends: "Les tarifs sont à jour.",
    },
    {
      to: "Paul",
      subject: "40 kg d’argile pour lundi",
      prompt: "Il nous faut 40 kg d’argile pour lundi.",
      says: ["L’argile arrive lundi."],
      ends: "Paul a commandé l’argile.",
    },
    {
      to: "Marin",
      subject: "La lettre de janvier",
      prompt: "Qui écrit la lettre de janvier ?",
      says: ["Voici la lettre, en une page.", "La lettre de janvier est prête."],
      thanks: "Courte et claire, merci.",
      ends: "Marin a écrit la lettre.",
    },
    {
      to: "Nour",
      subject: "Relire l’annonce",
      prompt: "Quelqu’un peut relire l’annonce ?",
      says: ["Il n’y a plus de faute."],
      ends: "Nour a relu l’annonce.",
    },
    {
      to: "Colette",
      subject: "Prévenir les 42 abonnés",
      prompt: "On peut prévenir les abonnés ?",
      says: ["Je prépare l’e-mail."],
      held: { bash: "pnpm newsletter", description: "Prépare l’e-mail" },
    },
    {
      to: "Ines",
      subject: "Une affiche pour le cours du soir",
      prompt: "Il nous faut une affiche pour le cours du soir.",
      says: ["J’en ai dessiné trois.", "Trois affiches à comparer."],
      thanks: "Elles sont très belles, merci.",
      ends: "Ines a dessiné trois affiches.",
    },
    {
      to: "Felix",
      subject: "Page d’inscription au cours du soir",
      prompt: "Il nous faut une page pour s’inscrire au cours du soir.",
      says: ["La page est en ligne.", "Oui, puis elle ouvre une liste d’attente."],
      more: "Elle se ferme quand le cours est complet ?",
      ends: "La page d’inscription est prête.",
    },
  ],
  notes: [
    "Les prix sont toujours TTC",
    "Photos : 400 Ko au plus",
    "Dix places par cours",
    "Ines choisit les photos",
    "Pas de cours les jours fériés",
    "Des phrases courtes sur le site",
    "Dire « argile », pas « terre »",
  ],
  pull: {
    title: "Inscription au cours du soir",
    body: [
      "Une page pour réserver sa place au cours du soir, avec les places restantes.",
      "",
      "- elle se ferme quand le cours est complet",
      "- un e-mail confirme la réservation",
      "- une liste d’attente après dix places",
      "- on peut annuler depuis l’e-mail",
      "- elle se lit bien sur un téléphone",
      "",
      "Nour a réservé, puis annulé, pour l’essayer.",
    ].join("\n"),
    commits: ["Ajoute la page du cours du soir", "Affiche les places restantes"],
  },
};

export const STAGE_COPY = { en: stage(en), fr: stage(fr) };
