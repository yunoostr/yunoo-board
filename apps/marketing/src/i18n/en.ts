// Source strings. Every other locale must provide the same shape (see `Messages`).
// `{name}` placeholders are filled at render time and must survive translation.
export const en = {
  layout: {
    defaultTitle: "Yunoo",
    defaultDescription:
      "A team of coding bots with names, jobs and skills. They plan, write, review and test, and only bring you the decisions.",
    socialImageAlt:
      "Yunoo, with its six round bots next to the line: Hand them an issue at nine. Read the PR at six.",
    homeLabel: "Yunoo home",
    docs: "Docs",
    download: "Download",
    language: "Language",
    mitLicensed: "MIT licensed",
    navDay: "The day",
    navTeam: "The team",
    changelog: "Changelog",
    releases: "Releases",
    privacy: "Privacy",
    support: "Support",
    license: "License",
    product: "Product",
    bots: "Bots",
    source: "Source",
    roleDeveloper: "Developer",
    roleReviewer: "Reviewer",
    roleTeamLead: "Team lead",
    roleQa: "QA",
    about: "A team of coding bots on your Mac or your server. Desktop and web.",
    openSource: "MIT licensed. Built in the open.",
  },
  home: {
    title: "Yunoo | A coding team that lives on your machine",
    description:
      "A team of coding bots with names, jobs and skills. They plan, write, review and test, and only bring you the decisions.",
    heroTitle: "Hand them an issue at nine. Read the PR at six.",
    heroLead: "Yunoo is a team of coding bots, each with a name, a job and its own skills.",
    heroBody: "They plan, write, review and test, and pass the work along by mail.",
    heroNote: "You only see the decisions, on your Mac or in a browser.",
    downloadForMac: "Download for macOS",
    downloadForWindows: "Download for Windows",
    downloadForLinux: "Download for Linux",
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
    chatLabel: "Conversation with Arthur",
    chatMessageHint: "Message Arthur",
    chatFirst: "I reproduced #214. Safari drops the cookie because we set it after the redirect.",
    planTitle: "Plan for #214",
    planSteps: [
      "Reproduce on Safari 17.4",
      "Set the cookie before the redirect",
      "Add an e2e test",
    ],
    approve: "Approve",
    approved: "Approved ✓",
    edit: "Edit",
    chatReply: "go. ask Léa for the test",
    chatLast: "On it. I've written to Léa, and Thomas gets the PR when it's up.",
    chatCaption: "09:38, approving Arthur's plan from the Yunoo desktop app.",
    runsTitle: "Runs where your code is.",
    runsLead: "Your Mac by default, your server when you want them working at night.",
    runsBody: "Same team, same inbox, wherever you open it.",
    places: [
      { title: "Your Mac", text: "The desktop app runs the whole team." },
      { title: "Your server", text: "One command on any Linux VPS." },
      { title: "In your browser", text: "Open your Yunoo server from any browser." },
    ],
    macRows: [
      { text: "Arthur", label: "working" },
      { text: "Camille", label: "working" },
      { text: "Léa", label: "done" },
    ],
    serverLines: ["curl …/install.sh | sh", "running as a service", "6 bots online"],
    browserRows: [
      { text: "Merge PR #231?", label: "waiting" },
      { text: "Run migration 0042?", label: "waiting" },
    ],
    endTitle: "Tomorrow at nine, it's your move.",
    endBody:
      "Free and open source. Download the app, sign in to the Claude Code or Codex plan you already have, and hand your first bot an issue.",
    installOnServer: "Install on a server",
  },
  download: {
    title: "Download Yunoo for macOS, Windows and Linux | Yunoo",
    description:
      "Download the official Yunoo desktop app for macOS, Windows or Linux, straight from the latest GitHub release.",
    breadcrumb: "Download",
    heading: "Download Yunoo.",
    lead: "Free and open source, MIT.",
    leadBody: "Every build on this page comes straight from our GitHub releases.",
    note: "Install it on your Mac, or put the team on a Linux server with one command.",
    views: {
      mac: {
        status: "macOS on Apple silicon detected",
        title: "Yunoo for macOS",
        body: "The desktop app runs the whole team on your Mac. Sign in to the Claude Code or Codex plan you already have and give your first bot an issue.",
        button: "Download for macOS",
        alt: "On an Intel Mac? {link}. macOS 13 or later.",
        altLink: "Download the x64 build",
        picked: "Picked the build for your Mac. See you inside.",
      },
      win: {
        status: "Windows detected",
        title: "Yunoo for Windows",
        body: "The desktop app runs the whole team on your PC. Sign in to the Claude Code or Codex plan you already have and give your first bot an issue.",
        button: "Download for Windows",
        alt: "On an Arm PC? {link}. Windows 10 or later.",
        altLink: "Download the arm64 build",
        picked: "Picked the build for your PC. See you inside.",
      },
      linux: {
        status: "Linux detected",
        title: "Yunoo for Linux",
        body: "The desktop app runs the whole team on your machine. Sign in to the Claude Code or Codex plan you already have and give your first bot an issue.",
        button: "Download for Linux",
        alt: "Prefer a package? {link}. x64 only.",
        altLink: "Download the .deb",
        picked: "Picked the build for your machine. See you inside.",
      },
      none: {
        title: "Choose your platform",
        body: "Yunoo runs on macOS, Windows and Linux. Pick your system below, every build is a direct download.",
      },
    },
    allReleases: "All releases",
    openReleases: "Open the releases page",
    latestRelease: "Latest release",
    forYou: "for you",
    tags: {
      "arm64.dmg": "macOS",
      "x64.dmg": "macOS Intel",
      "x64.exe": "Windows",
      "arm64.exe": "Windows Arm",
      "x86_64.AppImage": "Linux",
      "amd64.deb": "Linux",
    },
    cards: {
      mac: {
        title: "macOS",
        text: "macOS 13 or later, Apple silicon and Intel.",
        appleSilicon: "Apple silicon",
        intel: "Intel",
      },
      win: { title: "Windows", text: "Windows 10 or later, x64.", installer: "installer" },
      linux: { title: "Linux", text: "AppImage or .deb, x64." },
    },
    server: {
      title: "A server",
      text: "Any Linux VPS. The team keeps working at night.",
      copy: "Copy",
      copied: "Copied",
      stepsTitle: "Then, on the server",
      steps: [
        "Answer yes when the installer offers to set up Yunoo, or run yunoo up yourself. It asks how your apps reach the server: Tailscale, SSH or the local network. For Tailscale, install it and join your tailnet as root before you run the command above.",
        "With Tailscale or the local network, it shows a pairing link and a QR code. In the desktop app, open Settings → Environments → Add environment and paste the link.",
        "With SSH there is no link. In the desktop app, open Settings → Environments → Add environment → SSH and enter yunoo@<your server>.",
      ],
      guide: "Read the full guide",
    },
    terminal: "Terminal",
    missingTitle: "Something missing?",
    missingBody: "Every build, its checksums and the changelog live on the GitHub releases page.",
    githubReleases: "GitHub releases",
    readDocs: "Read the docs",
  },
  privacy: {
    title: "Privacy | Yunoo",
    description:
      "What the Yunoo apps keep on your device, what stays on your own computer or server, and what goes to other services, such as Expo for notifications and updates.",
    breadcrumb: "Privacy",
    heading: "Privacy",
    lead: "Yunoo has no account, no analytics and no ads.",
    leadBody:
      "This page covers the Yunoo mobile app (Yunoo Bots on the App Store) and the Yunoo desktop app and server. Yunoo is open source, so every claim here can be checked in the repository.",
    updated: "Last updated January 1, 2027.",
    sections: [
      {
        title: "How it works",
        paragraphs: [
          "Yunoo is a team of coding bots that runs on your own computer or server. The mobile app is a remote control for it. It connects to the Yunoo servers you pair with, over Tailscale, your local network or the address you gave it, and to nothing run by Yunoo.",
          "There is no Yunoo account and no Yunoo cloud. We do not receive your messages, your code, your files or any information that identifies you. Expo, which delivers the phone app's updates, can show us totals, such as the number of phones on each version.",
        ],
        bullets: [],
      },
      {
        title: "What stays on your phone",
        paragraphs: [],
        bullets: [
          "The list of machines you paired with, and the session credential each one gave the app, in the system's secure storage (the Keychain on iPhone, the Android Keystore on Android).",
          "A local database with your app preferences and an offline copy of threads and server details from your machines, so the app opens without waiting. Settings → About → Client Storage shows it and clears it.",
          "The database and preferences disappear with the app. On iPhone the Keychain can keep the machines' credentials after you delete the app. To erase them, remove each machine in the app before deleting it, or revoke the phone's session on the machine.",
        ],
      },
      {
        title: "Camera, microphone and photos",
        paragraphs: [],
        bullets: [
          "The camera scans the QR code that pairs the app with a machine, and takes photos you attach to a message. The app does not ask for access to your whole photo library: it uses the system picker, and only asks to save images you choose to save.",
          "The microphone is used only for voice input. Speech is turned into text on your phone when it supports it (the on-device speech models are downloaded from Apple or Google); otherwise the recording goes to your own machine to be transcribed there.",
          "If you switch on cloud transcription in Settings → Voice, your own machine (not the app, and not Yunoo) sends the recording, and vocabulary hints that include your project names, to the provider whose API key you entered: OpenAI, xAI, OpenRouter or ElevenLabs. The Voice settings say so where you switch it on.",
          "If you choose a cloud voice to read replies aloud, your machine sends that provider the text to read.",
        ],
      },
      {
        title: "What goes to your computer or server",
        paragraphs: [
          "Everything you do in the app goes to the machine you chose: your messages, the images you attach, your decisions and your settings. That machine is yours. From there, the coding agent you installed (Claude Code, Codex and others) talks to its own provider, under that provider's terms. For some providers, your machine also uses your sign-in to ask for your models or your limits, and repeats it by itself. No Yunoo server sits in between.",
          "An address you type by hand that starts with http:// is not encrypted outside Tailscale. Use it only on a network you trust.",
        ],
        bullets: [],
      },
      {
        title: "What goes to third parties: notifications",
        paragraphs: [
          "If you allow notifications, the app tells you when a bot needs a decision or a pull request is ready. These go through Expo's push service, then Apple (APNs) on iPhone or Google (FCM) on Android.",
        ],
        bullets: [
          "Your push token. To get it, the app sends Expo the native Apple (APNs) or Google (FCM) token of your phone, with the identifiers of the Yunoo project and app, and an installation identifier created on the phone. It then stores the Expo token on each of your machines with your phone's platform (iOS or Android), the language of the app (English or French) and the kinds of notification you chose.",
          "In each notification, sent by your machine to Expo: the bot's name, the headline of the decision (the question the bot asks you, cut to 150 characters) or the title of the pull request, the number of items waiting, and the identifiers the app needs to open the right screen.",
          "Expo passes the notification to Apple or Google, which deliver it. Their privacy policies apply to what they receive.",
          "No other message text, thread title or code is in a notification.",
          "To stop them, turn off both kinds in Settings → Notifications while notifications are still allowed. If you only block them in your phone's system settings, the phone stops showing them but your machine can still send them to Expo. Removing a machine from the app asks that machine to forget your phone.",
        ],
      },
      {
        title: "What goes to third parties: updates, icons, images and Git",
        paragraphs: [],
        bullets: [
          "Updates of the phone app. A version installed from a store asks Expo for an update each time it starts, downloads it and runs it at the next start. The request carries the platform, the app's native version, the update it runs and a random identifier that Expo's update library creates on the phone. That identifier stays the same from one start to the next. There is no setting to turn this off.",
          "Errors at startup. If the phone app fails while it opens, its next update request can carry the beginning of the error message (up to 1,024 characters) and the identifiers of the updates that failed.",
          "Site icons. When a message, a pull request description or a Markdown file shows a link to a public website, the web and desktop apps ask Google for its icon. Google gets the site's host name, such as example.com, never the full address. An internal site under a public domain, such as wiki.acme.com, counts as public. There is no setting to turn this off yet.",
          "Git remotes and code hosts. While an app shows a project, your machine fetches its branch from your Git remote, every 30 seconds by default. Settings → Maintenance → Background activity → Git fetch interval stops this when set to 0. If your machine is signed in to the code host, such as GitHub, it also reads your pull requests there by itself, even with no app open.",
          "Images from other sites. Images in a message or a pull request, profile pictures and the icons of pages an agent opens can load from the site that hosts them, on the phone too.",
          'Each of these services sees your IP address, as any website does. The "Data Yunoo sends" page, linked below, has the full list.',
        ],
      },
      {
        title: "What does not exist",
        paragraphs: [],
        bullets: [
          "No analytics or usage tracking, in the apps or on the server.",
          "No crash reporting service. The only error the phone app sends is the startup error described above. Apple and Google may offer you their own diagnostics sharing in your phone's settings, which is separate from Yunoo.",
          "No advertising, no advertising identifier, and no sale of your data.",
        ],
      },
      {
        title: "The desktop app and the server",
        paragraphs: [
          'The same applies: no analytics, no account. Besides the icons and images above, some things reach the network on their own, with no install identifier. The desktop app asks GitHub whether a new version exists, 30 seconds after launch and every 4 hours; Settings → About → Updates turns the periodic check off. The server downloads model prices (the LiteLLM price list on GitHub, cached for 24 hours). If Settings → Maintenance → Updates is on, the server also reads a list of known models from GitHub and asks the registries of the agent providers whether their command line tools are out of date. Smaller requests, such as spelling dictionaries on Windows and Linux, are on the "Data Yunoo sends" page.',
          "You can also send diagnostics (OpenTelemetry) to a receiver of your own, from Settings → Maintenance → Diagnostics. It is off until you set it up.",
        ],
        bullets: [],
      },
      {
        title: "Changes and questions",
        paragraphs: [
          "When this page changes, the date above changes with it, and the history is in the repository. For a question, open an issue on GitHub from the support page. To report a security problem, use GitHub's private vulnerability reporting.",
        ],
        bullets: [],
      },
    ],
    dataLink: "Data Yunoo sends",
    supportLink: "Support",
  },
  support: {
    title: "Support | Yunoo",
    description: "How to get help with Yunoo: GitHub issues, the docs and the community.",
    breadcrumb: "Support",
    heading: "Support",
    lead: "Open an issue on GitHub.",
    leadBody:
      "Yunoo is built in the open and its maintainers read the issues. It is the fastest way to reach them, for the desktop app, the server and the mobile app.",
    cards: [
      {
        title: "Ask for help or report a bug",
        text: "Open an issue. Tell us what you did, what you expected, what happened, and your Yunoo version (Settings → About on mobile and desktop). Do not paste secrets or private code.",
        button: "Open an issue",
      },
      {
        title: "Read the docs",
        text: "Installing a server, pairing a phone, Tailscale, notifications and the usual questions are covered in the user guide.",
        button: "Read the docs",
      },
      {
        title: "Talk to other users",
        text: "The Discord server is where users and maintainers chat.",
        button: "Join the Discord",
      },
      {
        title: "Report a security problem",
        text: "Please do not open a public issue. Use GitHub's private vulnerability reporting, so it can be fixed before it is public.",
        button: "Report privately",
      },
    ],
    noEmail: "There is no support email address: GitHub issues are the support channel.",
    privacyNote: "Questions about your data? Read the privacy page.",
  },
};

type Widen<T> = T extends string
  ? string
  : T extends ReadonlyArray<infer Item>
    ? ReadonlyArray<Widen<Item>>
    : { readonly [Key in keyof T]: Widen<T[Key]> };

export type Messages = Widen<typeof en>;
