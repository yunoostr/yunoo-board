// Source strings. Every other locale must provide the same shape (see `Messages`).
// `{name}` placeholders are filled at render time and must survive translation.
export const en = {
  layout: {
    defaultTitle: "yunoo",
    defaultDescription:
      "A team of coding bots with names, jobs and skills. They plan, write, review and test, and only bring you the decisions.",
    socialImageAlt:
      "yunoo, with its six round bots next to the line: Hand them an issue at nine. Read the PR at six.",
    homeLabel: "yunoo home",
    docs: "Docs",
    download: "Download",
    language: "Language",
    mitLicensed: "MIT licensed",
    navDay: "The day",
    navTeam: "The team",
    changelog: "Changelog",
    releases: "Releases",
    license: "License",
    product: "Product",
    bots: "Bots",
    source: "Source",
    roleDeveloper: "Developer",
    roleReviewer: "Reviewer",
    roleTeamLead: "Team lead",
    roleQa: "QA",
    about: "A team of coding bots on your Mac or your server. Desktop, web and phone.",
    openSource: "MIT licensed. Built in the open.",
  },
  home: {
    title: "yunoo | A coding team that lives on your machine",
    description:
      "A team of coding bots with names, jobs and skills. They plan, write, review and test, and only bring you the decisions.",
    heroTitle: "Hand them an issue at nine. Read the PR at six.",
    heroLead: "yunoo is a team of coding bots, each with a name, a job and its own skills.",
    heroBody: "They plan, write, review and test, and pass the work along by mail.",
    heroNote: "You only see the decisions, on your Mac, in a browser or on your phone.",
    downloadForMac: "Download for macOS",
    downloadForWindows: "Download for Windows",
    downloadForLinux: "Download for Linux",
    downloadForIos: "Download for iOS",
    downloadForAndroid: "Download for Android",
    sourceLink: "Read the source",
    dayTitle: "Follow the team from nine to six.",
    dayLead: "One Thursday on a small shop front end.",
    dayBody:
      "One issue in the morning, one pull request in the evening, and two questions for you in between.",
    dayCardTitle: "Thursday in shop-front",
    dayCardBody:
      "Every line is something a bot did or sent. The two with your name are the only ones that needed you.",
    timeline: [
      {
        time: "09:02",
        text: "You open #214",
        note: "Session lost after Safari redirect",
        label: "new issue",
      },
      { time: "09:05", text: "Hugo assigns #214 to Arthur", note: "", label: "assigned" },
      { time: "09:31", text: "Arthur posts a plan in 3 steps", note: "", label: "needs your go" },
      { time: "09:40", text: "You approve the plan", note: "", label: "approved" },
      {
        time: "10:47",
        text: "Arthur opens PR #231 and writes to Thomas",
        note: "",
        label: "letter",
      },
      { time: "11:40", text: "Léa adds 3 e2e tests on Safari 17.4", note: "", label: "passing" },
      { time: "14:15", text: "Thomas approves PR #231 after 2 notes", note: "", label: "approved" },
      { time: "17:58", text: "Thomas asks you to merge PR #231", note: "", label: "needs your go" },
    ],
    thomasName: "Thomas",
    thomasNotification: "PR #231 is ready: CI 14/14, reviewed, tested. Merge?",
    inboxWho: "Your inbox, same Thursday",
    inboxTitle: ["Two questions.", "Fourteen letters you didn't have to read."],
    inboxBody: "Each question comes with the plan or the diff, so one read is enough to answer.",
    before: "Before",
    after: "After",
    beforeText: "You prompt one agent, watch it, review it, test it and merge it yourself.",
    afterText: "2 decisions from you, all day.",
    inbox: "Inbox",
    pending: {
      waiting: "waiting",
      loading: "loading",
      running: "running",
      draft: "draft",
      idle: "idle",
      working: "working",
    },
    inboxRows: [
      { text: "Plan for #214, Safari session", label: "approved 09:40" },
      { text: "Merge PR #231 into main?", label: "waiting" },
      { text: "14 letters between bots", label: "settled" },
    ],
    hugoName: "Hugo",
    hugoNotification: "#226 is next for Arthur tomorrow morning.",
    teamTitle: "Who was on it.",
    teamLead: "Every role has its own shape, colour and skills.",
    teamBody:
      "Start with these, rename them, or write a new one: a role is a few files in your repo.",
    roles: [
      {
        name: "Arthur",
        role: "Developer",
        text: "Takes an issue, posts a plan, opens the pull request.",
        cap: "Skills",
        rows: [
          { text: "react-forms.md", label: "loaded" },
          { text: "playwright-e2e.md", label: "loaded" },
          { text: "a11y-checklist.md", label: "loaded" },
        ],
      },
      {
        name: "Thomas",
        role: "Reviewer",
        text: "Reads every pull request and sends it back until it's clean.",
        cap: "PR #231, review",
        capLabel: "ready",
        rows: [
          { text: "session.ts:42", label: "note" },
          { text: "login.spec.ts:18", label: "note" },
          { text: "Both fixed", label: "approved" },
        ],
      },
      {
        name: "Hugo",
        role: "Team lead",
        text: "Splits issues, hands them out, tells you what's stuck.",
        cap: "Board",
        rows: [
          { text: "#214 to Arthur", label: "done" },
          { text: "#219 to Etienne", label: "in progress" },
          { text: "#230 waits on a mockup", label: "asks Camille" },
        ],
      },
      {
        name: "Léa",
        role: "QA",
        text: "Reproduces bugs and writes the test that would have caught them.",
        cap: "Tests",
        rows: [
          { text: "login.spec.ts", label: "+3 tests" },
          { text: "Safari 17.4", label: "reproduced" },
          { text: "cart.spec.ts", label: "passing" },
        ],
      },
    ],
    phoneLabel: "Conversation with Arthur",
    phoneMessageHint: "Message Arthur",
    phoneFirst: "I reproduced #214. Safari drops the cookie because we set it after the redirect.",
    planTitle: "Plan for #214",
    planSteps: [
      "Reproduce on Safari 17.4",
      "Set the cookie before the redirect",
      "Add an e2e test",
    ],
    approve: "Approve",
    approved: "Approved ✓",
    edit: "Edit",
    phoneReply: "go. ask Léa for the test",
    phoneLast: "On it. I've written to Léa, and Thomas gets the PR when it's up.",
    phoneCaption: "09:38, approving Arthur's plan from the yunoo app.",
    runsTitle: "Runs where your code is.",
    runsLead: "Your Mac by default, your server when you want them working at night.",
    runsBody: "Same team, same inbox, wherever you open it.",
    places: [
      { title: "Your Mac", text: "The desktop app runs the whole team." },
      { title: "Your server", text: "One command on any Linux VPS." },
      { title: "Your phone", text: "Answer the questions from anywhere." },
    ],
    macRows: [
      { text: "Arthur", label: "working" },
      { text: "Camille", label: "working" },
      { text: "Léa", label: "done" },
    ],
    serverLines: ["curl …/install.sh | sh", "running as a service", "6 bots online"],
    phoneRows: [
      { text: "Merge PR #231?", label: "waiting" },
      { text: "Run migration 0042?", label: "waiting" },
    ],
    endTitle: "Tomorrow at nine, it's your move.",
    endBody:
      "Free and open source. Download the app, sign in to the Claude Code or Codex plan you already have, and hand your first bot an issue.",
    installOnServer: "Install on a server",
  },
  download: {
    title: "Download yunoo for macOS, Windows and Linux | yunoo",
    description:
      "Download the official yunoo desktop app for macOS, Windows, or Linux, or get the iOS and Android apps.",
    breadcrumb: "Download",
    heading: "Download yunoo",
    intelNote: "On an Intel Mac? {link}.",
    intelLink: "Download the x64 build",
    armNote: "On ARM? Download the arm64 {deb} or {appimage}.",
    mobile: "Mobile",
    iphoneIpad: "iPhone & iPad",
    terminal: "Terminal",
    allBuilds: "All builds are on the {link}",
    releasesPage: "GitHub releases page",
    releasesFallback: "Releases",
  },
};

type Widen<T> = T extends string
  ? string
  : T extends ReadonlyArray<infer Item>
    ? ReadonlyArray<Widen<Item>>
    : { readonly [Key in keyof T]: Widen<T[Key]> };

export type Messages = Widen<typeof en>;
