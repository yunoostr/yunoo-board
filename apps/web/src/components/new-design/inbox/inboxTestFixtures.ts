import type { EnvironmentAppTrouble } from "@yunoo/client-runtime/state/appTroubles";
import type { EnvironmentWorkflowQuestion } from "@yunoo/client-runtime/state/codeWorkflows";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/models";
import {
  AutomationInboxItem,
  Bot,
  type BotId,
  EnvironmentId,
  InboxItem,
  type InboxItemId,
} from "@yunoo/contracts";
import { Schema } from "effect";

export const home = EnvironmentId.make("home");

const botOf = (id: string, name: string, color: string, accessory: string) =>
  ({
    id: id as BotId,
    name,
    picture: { kind: "yunoo", color, accessory },
    updatedAt: "2027-01-02T08:00:00.000Z",
  }) as Bot;
export const bots = [
  botOf("colette", "Colette", "#e85aa0", "beret"),
  botOf("marin", "Marin", "#38a3f1", "pencil"),
  botOf("felix", "Félix", "#f08c2e", "glasses"),
  botOf("paul", "Paul", "#e5534b", "tag"),
];

const decodeItem = Schema.decodeSync(InboxItem);
const base = (id: string, botId: string, title: string, minutes: number) => ({
  id: id as InboxItemId,
  threadId: `thread-${id}`,
  botId,
  projectId: "poterie-web",
  title,
  summary: "",
  createdAt: new Date(Date.now() - minutes * 60_000).toISOString(),
  readAt: null,
  doneAt: null,
  ticket: { source: "thread" as const, key: `thread-${id}`, label: null, title, url: null },
});

export const question = decodeItem({
  ...base("annonce", "colette", "Annonce du cours du soir", 6),
  kind: "question",
  requestId: "r-annonce",
  summary: "Nour a relu le texte, et l'affiche est jointe.",
  ask: { type: "answer", recommended: { envoi: [0] } },
  questions: [
    {
      id: "envoi",
      header: "Envoi",
      question: "J'envoie l'annonce aux 42 personnes ?",
      options: [
        { label: "Envoyer (Recommended)", description: "Elle part tout de suite." },
        { label: "Attendre lundi", description: "Elle part lundi à 9 h." },
      ],
    },
  ],
});

export const questions = decodeItem({
  ...base("lettre", "colette", "Lettre de janvier", 9),
  kind: "question",
  requestId: "r-lettre",
  ask: { type: "answer", recommended: { ton: [0] } },
  questions: [
    {
      id: "ton",
      header: "Ton",
      question: "Quel ton pour la lettre ?",
      options: [
        { label: "Chaleureux (Recommended)", description: "Comme celle de décembre." },
        { label: "Sobre", description: "Les dates et les prix." },
      ],
    },
    {
      id: "sujets",
      header: "Sujets",
      question: "De quoi parle-t-elle ?",
      multiSelect: true,
      minSelections: 1,
      required: true,
      options: [
        { label: "Le cours du soir", description: "Dix places dès le 14 janvier." },
        { label: "Les bons cadeaux", description: "Neuf ne sont pas utilisés." },
        { label: "Le four", description: "Il est réparé." },
      ],
    },
    { id: "signature", header: "Signature", question: "Qui la signe ?", options: [] },
  ],
});

const approval = (id: string, botId: string, title: string, minutes: number) => ({
  ...base(id, botId, title, minutes),
  kind: "approval" as const,
  requestId: `r-${id}`,
  requestKind: "command" as const,
  command: null as string | null,
  reason: null as string | null,
  worktreePath: "/home/atelier/worktrees/poterie-web/cours-du-soir",
  runtimeMode: "approval-required" as const,
  options: [
    { decision: "accept" as const, label: "Approve" },
    { decision: "acceptForSession" as const, label: "Always allow this session" },
    { decision: "decline" as const, label: "Decline" },
  ],
  projectRules: null,
  ask: { type: "approve" as const },
});

export const command = decodeItem({
  ...approval("ligne", "felix", "Mise en ligne", 2),
  command: 'vp run build\nrm -rf "$SITE/ancien"\nrsync -a dist/ "$SITE/"',
  reason: "Le site est prêt, je remplace l'ancienne version.",
  projectRules: {
    rules: ["Bash(vp run build)", "Bash(rsync -a dist/ *)"],
    file: ".claude/settings.local.json",
  },
});

export const longCommand = decodeItem({
  ...approval("boutique", "felix", "Déménager la boutique", 14),
  command: Array.from(
    { length: 60 },
    (_, index) => `cp -a "$ANCIEN/lot-${index + 1}" "$NOUVEAU/lot-${index + 1}"`,
  ).join("\n"),
  reason: "Je copie la boutique sur le nouveau serveur.",
  worktreePath: null,
});

export const fileRead = decodeItem({
  ...approval("archives", "marin", "Relire les archives", 25),
  requestKind: "file-read",
  command: "/home/atelier/documents/inscrits-2026.csv",
  reason: "Je vérifie que personne n'est inscrit deux fois.",
});

export const appCall = decodeItem({
  ...approval("jeanne", "colette", "Réponse à Jeanne", 5),
  requestKind: "mcp-elicitation",
  command: "GMAIL_SEND_EMAIL",
  appCall: {
    bot: { id: "colette", name: "Colette" },
    askers: [{ id: "marin", name: "Marin", allowed: false }],
    app: { slug: "gmail", name: "Gmail" },
    account: { label: "contact@atelier.example" },
    tool: { name: "GMAIL_SEND_EMAIL", title: "Send email", kind: "write" },
    arguments: {
      recipient_email: "jeanne@exemple.example",
      subject: "Votre bon cadeau",
      body: "Bonjour Jeanne,\n\nVotre bon cadeau est prolongé jusqu'au 30 juin.\n\nÀ bientôt,\nL'atelier",
    },
  },
});

export const plan = decodeItem({
  ...base("at43", "colette", "Bons cadeaux", 7),
  kind: "issue-plan",
  issueId: "issue-43",
  identifier: "AT-43",
  plan: "Écrire une seule fois à chaque personne qui n'a pas utilisé son bon.\n\n1. **Lister les bons non utilisés**\n2. **Écrire le message**\n3. **Vous montrer la liste**",
  ask: { type: "approve-plan", identifier: "AT-43" },
});

export const failedPlan = decodeItem({
  ...base("at38", "marin", "Bilan de décembre", 15),
  kind: "issue-plan",
  issueId: "issue-38",
  identifier: "AT-38",
  plan: "",
  failed: true,
  summary: "Marin s'est arrêté avant d'écrire son plan.",
  ask: { type: "retry-plan", identifier: "AT-38" },
});

export const pullRequest = decodeItem({
  ...base("pr42", "felix", "Page d'inscription", 1),
  kind: "pr-ready",
  ask: { type: "merge", number: 42 },
  pullRequest: {
    url: "https://example.com/atelier/poterie-web/pull/42",
    host: "example.com",
    repository: "atelier/poterie-web",
    number: 42,
    title: "Ajouter la page d'inscription au cours du soir",
    headBranch: "cours-du-soir",
    baseBranch: "main",
    reviewDecision: "approved",
    additions: 254,
    deletions: 29,
    changedFiles: 6,
    headSha: "a41c9e2f0b7d4c5e8a9b0c1d2e3f4a5b6c7d8e9f",
  },
});

/** The same pull request as its host has it now: open, and one that merges. */
export const pullRequestDetail = {
  state: "open",
  isDraft: false,
  mergeability: "mergeable",
  provider: "github",
  baseBranch: "main",
  headSha: "a41c9e2f0b7d4c5e8a9b0c1d2e3f4a5b6c7d8e9f",
  additions: 254,
  deletions: 29,
  changedFiles: 6,
  reviewThreads: [],
  overviewThreads: [],
  checks: [],
  capabilities: { actions: ["merge"], mergeMethods: ["squash"] },
  mergeCapabilities: { squash: true },
  viewerPermissions: { actions: ["merge"] },
};

export const betweenBots = decodeItem({
  ...base("echange", "marin", "Prix du mercredi", 40),
  kind: "between-bots",
  exchangeId: "m2",
  ask: { type: "let-continue", fromBotId: "colette", toBotId: "marin" },
  messages: [
    {
      id: "m2",
      fromBotId: "colette",
      toBotId: "marin",
      type: "question",
      fromThreadId: "thread-echange",
      toThreadId: null,
      subject: "Le prix du mercredi",
      body: "Il me faut le prix avant ce soir.",
      links: {},
      inReplyTo: null,
      exchangeId: "m2",
      createdAt: "2027-01-02T08:00:00.000Z",
      status: "held",
    },
  ],
} as never);

/** An approval whose way to be accepted this version does not know. */
export const unknownAsk = decodeItem({
  ...approval("nouveau", "paul", "Commande de terre", 50),
  command: "node scripts/commande.mjs",
  projectRules: { rules: ["Bash(node scripts/commande.mjs:*)"], file: "reglages.json" },
  ask: { type: "approve-with-a-signature" },
} as never);

export const answered = decodeItem({
  ...base("terre", "paul", "Commande de terre", 1500),
  kind: "approval",
  requestId: "r-terre",
  requestKind: "command",
  command: "node scripts/commande.mjs --sacs 20",
  reason: "Le prix n'a pas bougé depuis décembre.",
  worktreePath: null,
  runtimeMode: "approval-required",
  options: [],
  projectRules: null,
  ask: { type: "approve" },
  outcome: "denied",
  doneAt: "2027-01-01T10:00:00.000Z",
});

export const automation = Schema.decodeSync(AutomationInboxItem)({
  id: "run-1:ok",
  automationId: "relance",
  automationName: "Relancer les bons cadeaux",
  runId: "run-1",
  step: "ok",
  createdAt: new Date(Date.now() - 10 * 60_000).toISOString(),
  doneAt: null,
  kind: "approval",
  question: "J'envoie la relance aux neuf personnes ?",
  asked: { title: "J'envoie la relance aux neuf personnes ?", body: [] },
  approveLabel: "",
  refuseLabel: "",
  deadline: "2027-01-03T09:00:00.000Z",
  outcome: null,
  bot: { id: "colette" },
  ifApproved: {
    targets: [
      {
        kind: "issue",
        name: "AT-43",
        title: "Bons cadeaux de Noël à relancer",
        changes: [
          { action: "comment" },
          { action: "setState", value: "En cours" },
          { action: "replaceAssignees", value: "Colette" },
        ],
      },
    ],
    bots: [{ id: "colette" }],
  },
  ifRefused: { targets: [] },
} as never);

export const workflow: EnvironmentWorkflowQuestion = {
  environmentId: home,
  item: {
    id: "workflow:run-9:prix",
    createdAt: new Date(Date.now() - 30 * 60_000).toISOString(),
    doneAt: null,
    question: {
      runId: "run-9",
      name: "prix",
      request: {
        title: "Quel prix pour l'atelier des enfants ?",
        choices: ["14 €", "16 €"],
        choiceDetails: [
          { value: "14 €", description: "S'équilibre dès huit enfants." },
          { value: "16 €", description: "S'équilibre dès sept enfants." },
        ],
      },
      askedAt: "2027-01-02T08:00:00.000Z",
      thread: null,
    },
    run: { runId: "run-9", workflow: "prix-du-mercredi", status: "waiting" },
  } as never,
};

export const appTrouble: EnvironmentAppTrouble = {
  environmentId: home,
  item: {
    id: "app-lost:gmail",
    kind: "lost",
    createdAt: "2027-01-01T08:00:00.000Z",
    doneAt: null,
    lost: {
      id: "gmail-1",
      app: "gmail",
      name: "Gmail",
      status: "expired",
      seenAt: "2027-01-01T08:00:00.000Z",
      bots: ["colette" as BotId],
    },
  },
};

/** A thread at work, with nothing for the owner. */
export const movingThread = (id: string, botId: string, title: string): EnvironmentThreadShell =>
  ({
    id,
    environmentId: home,
    title,
    updatedAt: "2027-01-02T08:00:00.000Z",
    archivedAt: null,
    settledAt: null,
    settledOverride: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    pullRequests: [],
    issues: [],
    latestRun: { status: "running", completedAt: null },
    runtime: { status: "running" },
    source: { botId, lineage: { relationshipToParent: null } },
  }) as never;
