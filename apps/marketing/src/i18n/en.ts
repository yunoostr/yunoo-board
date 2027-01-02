// Source strings. Every other locale must provide the same shape (see `Messages`).
// `{name}` placeholders are filled at render time and must survive translation.
export const en = {
  layout: {
    defaultTitle: "Yunoo",
    defaultDescription:
      "Yunoo runs a team of AI bots with the Claude or Codex plan you already have. Free and open source, for macOS, Windows, Linux and your own server.",
    socialImageAlt:
      "A house cut open, with a bot at work in each room, next to the line: There’s a team living in your computer.",
    homeLabel: "Yunoo home",
    docs: "Docs",
    // "Star on GitHub" on large screens, "Star" on phones, the count alone once there is one.
    star: { verb: "Star", where: "on GitHub", count: "{count} stars" },
    changelog: "Changelog",
    privacy: "Privacy",
    support: "Support",
    language: "Language",
  },
  home: {
    title: "Yunoo, a team of AI bots on your computer",
    // `{n}` breaks the line on phones and desktops, `{t}` on tablets.
    heroTitle: "There’s a team {n}living {t}in your {n}computer.",
    heroLead: "Yunoo runs a team of AI bots with the Claude or Codex plan you already have.",
    downloadForMac: "Download for macOS",
    downloadForWindows: "Download for Windows",
    downloadForLinux: "Download for Linux",
    seeDownloads: "See the downloads",
    sourceLink: "Read the code",
    houseLabel:
      "A house cut open. In each room, a bot is at work: one writes, one builds, one reviews, one hands out the work. A folder rides the lift between them.",
    lift: "Lift",
    moon: "Moon",
    roles: {
      marin: "writes",
      felix: "builds",
      colette: "announces",
      nour: "reviews",
      paul: "watches the costs",
      zoe: "hands out the work",
      ines: "Ines draws",
    },
    handoff: {
      title: "They hand work to each other",
      text: "One bot builds, another reviews, and you get the result.",
      steps: [
        {
          who: "Zoé",
          verb: "hands over",
          time: "09:05",
          message: "Fix the double charge{more}.",
          more: " at checkout",
        },
        {
          who: "Felix",
          verb: "asks Nour",
          time: "10:47",
          message: "It’s up{more}. Can you check it?",
          more: ", with a test",
        },
        {
          who: "Nour",
          verb: "replies",
          time: "11:20",
          message: "All good. Ready to merge.",
          more: "",
        },
      ],
      status: "Ready to merge",
      pullRequest: "Charge a card only once",
      approved: "Approved by Nour",
      merge: "Merge",
    },
    inbox: {
      title: "You make the calls",
      text: "Questions, approvals and pull requests wait in one inbox.",
      windowTitle: "Inbox",
      windowLabel: "Example of the Yunoo inbox",
      forYou: "For you",
      question: "Ship version 2.4 to 1,200 customers?",
      context: "Tests pass, and the release notes are attached.",
      answers: [
        { label: "Ship it", effect: "It goes live now.", done: "Shipped" },
        { label: "Wait for Monday", effect: "It goes live at 9 am.", done: "Monday it is" },
      ],
      next: {
        question: "Who gets the CSV export?",
        context: "It works. Only this choice is left.",
        answers: [
          { label: "Pro plan", effect: "A reason to upgrade." },
          { label: "Everyone", effect: "Free plan included." },
        ],
      },
    },
    memory: {
      title: "They remember",
      text: "Each bot takes notes and reads them before the next task.",
      notes: [
        { text: "Never deploy on a Friday", date: "14 December" },
        { text: "Amounts are stored in cents", date: "20 December" },
      ],
    },
    automations: {
      title: "Work that starts itself",
      text: "Every Monday, on a new issue, or when another service calls.",
    },
    design: {
      title: "Ask for a screen",
      text: "Compare three ideas, then comment on the one you keep.",
      windowLabel:
        "Three ideas for a pricing page side by side. A comment asks for a yearly price that stands out, and Ines answers that it is done.",
      file: "Website",
      page: "Pricing page",
      priceIdea: "The price first",
      yearIdea: "The year first",
      plansIdea: "Side by side",
      price: "€9",
      priceTitle: "Just one price",
      priceText: "Everything included.",
      priceButton: "Start for free",
      yearPrice: "€90",
      year: "a year",
      free: "Two months free.",
      month: "Or €9 a month.",
      yearButton: "Choose yearly",
      plansTitle: "Pick your plan",
      plansText: "Change it any time.",
      plansButton: "Compare plans",
      comment: "Can the yearly price stand out?",
      reply: "Done. The button stays where you put it.",
    },
    spaces: {
      title: "One home per project",
      text: "Bots only write to bots in the same space.",
      mobile: "Mobile app",
      website: "Website",
      tools: "Internal tools",
    },
    plan: {
      title: "No new subscription",
      text: "Bots run on Claude, Codex or OhMyPi.",
    },
    source: {
      title: "Free and open source",
      text: "Read the code, change it, run your own.",
    },
    places: {
      computer: { title: "Your computer", text: "Install the app and start." },
      server: {
        title: "Your server",
        text: "Bots keep working when your laptop is closed.",
      },
      phone: {
        title: "Your phone",
        text: "Answer from the browser.",
        asks: "Paul asks",
        question: "The server bill is up 30%. Turn off the idle ones?",
        yes: "Yes, turn them off",
        no: "Not this week",
      },
    },
    downloads: {
      title: "Move a team in.",
      mac: { title: "macOS", text: "macOS 13 or later", main: "Apple silicon", other: "Intel" },
      win: { title: "Windows", text: "Windows 10 or later", main: "Intel or AMD", other: "Arm" },
      linux: { title: "Linux", text: "x64 only", main: "AppImage", other: ".deb" },
      buttonLabel: "Download for {system}, {build}",
      server: {
        title: "Server",
        text: "Ubuntu 24.04 or Debian 12",
        copy: "Copy",
        copied: "Copied",
      },
    },
    faq: {
      title: "Before you install",
      questions: [
        {
          question: "Why not just use Claude Code or Codex?",
          answer:
            "Yunoo runs them for you. It adds bots with a name and a memory, who hand work to each other, and one inbox for you.",
        },
        {
          question: "Does it work with my current plan?",
          answer:
            "Yes, with Claude and Codex. An API key works too. Your provider’s terms still apply, so read them before you run several bots.",
        },
        {
          question: "What does Yunoo cost?",
          answer: "Nothing. It is free and open source. You only pay your AI provider.",
        },
        {
          question: "Does my code go through your servers?",
          answer:
            "No. It goes from your computer to the AI provider you choose. Yunoo sends no usage data.",
        },
        {
          question: "Can a bot act without asking me?",
          answer:
            "Yes, by default. For each bot, you can choose to be asked every time, or only for risky actions.",
        },
        {
          question: "Do bots work when my computer is off?",
          answer: "Yes, if Yunoo runs on a server. You answer from your phone’s browser.",
        },
      ],
      more: "Read the full FAQ",
    },
    bell: {
      title: "Ring. They’re in.",
      hello: "Hello!",
      ring: "Ring the bell",
    },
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
      win: {
        title: "Windows",
        text: "Windows 10 or later, Intel, AMD and Arm.",
        intel: "Intel or AMD",
        arm: "Arm",
      },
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
    description: "How to get help with Yunoo: GitHub issues and the docs.",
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
