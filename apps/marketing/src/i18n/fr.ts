import type { Messages } from "./en";

export const fr: Messages = {
  layout: {
    defaultTitle: "Yunoo",
    defaultDescription:
      "Une équipe de bots de code qui ont un nom, un métier et des compétences. Ils planifient, écrivent, relisent et testent, et ne t'apportent que les décisions.",
    socialImageAlt:
      "Yunoo, avec ses six bots tout ronds à côté de la phrase : Hand them an issue at nine. Read the PR at six.",
    homeLabel: "Accueil Yunoo",
    docs: "Docs",
    download: "Télécharger",
    language: "Langue",
    mitLicensed: "Licence MIT",
    navDay: "La journée",
    navTeam: "L'équipe",
    changelog: "Changelog",
    releases: "Versions",
    privacy: "Confidentialité",
    support: "Assistance",
    license: "Licence",
    product: "Produit",
    bots: "Bots",
    source: "Source",
    roleDeveloper: "Développeur",
    roleReviewer: "Relecteur",
    roleTeamLead: "Chef d'équipe",
    roleQa: "QA",
    about: "Une équipe de bots de code sur ton Mac ou ton serveur. Bureau et web.",
    openSource: "Licence MIT. Construit au grand jour.",
  },
  home: {
    title: "Yunoo | Une équipe de code qui vit sur ta machine",
    description:
      "Une équipe de bots de code qui ont un nom, un métier et des compétences. Ils planifient, écrivent, relisent et testent, et ne t'apportent que les décisions.",
    heroTitle: "Donne-leur une issue à 9 h. Relis la PR à 18 h.",
    heroLead:
      "Yunoo est une équipe de bots de code, chacun avec un prénom, un métier et ses propres compétences.",
    heroBody:
      "Ils planifient, écrivent, relisent et testent, et se passent le travail par courrier.",
    heroNote: "Tu ne vois que les décisions, sur ton Mac ou dans un navigateur.",
    downloadForMac: "Télécharger pour macOS",
    downloadForWindows: "Télécharger pour Windows",
    downloadForLinux: "Télécharger pour Linux",
    sourceLink: "Lire le code source",
    dayTitle: "Suis l'équipe de 9 h à 18 h.",
    dayLead: "Un jeudi sur le frontend d'une petite boutique en ligne.",
    dayBody:
      "Une issue le matin, une pull request le soir, et deux questions pour toi entre les deux.",
    dayCardTitle: "Jeudi sur shop-front",
    dayCardBody:
      "Chaque ligne est quelque chose qu'un bot a fait ou envoyé. Les deux à ton nom sont les seules qui avaient besoin de toi.",
    timeline: [
      {
        time: "09:02",
        text: "Tu ouvres #214",
        note: "Session perdue après la redirection Safari",
        label: "nouvelle issue",
      },
      { time: "09:05", text: "Hugo confie #214 à Arthur", note: "", label: "assignée" },
      {
        time: "09:31",
        text: "Arthur poste un plan en 3 étapes",
        note: "",
        label: "attend ton feu vert",
      },
      { time: "09:40", text: "Tu valides le plan", note: "", label: "validé" },
      {
        time: "10:47",
        text: "Arthur ouvre la PR #231 et écrit à Thomas",
        note: "",
        label: "courrier",
      },
      { time: "11:40", text: "Léa ajoute 3 tests e2e sur Safari 17.4", note: "", label: "passent" },
      {
        time: "14:15",
        text: "Thomas approuve la PR #231 après 2 remarques",
        note: "",
        label: "approuvée",
      },
      {
        time: "17:58",
        text: "Thomas te demande de fusionner la PR #231",
        note: "",
        label: "attend ton feu vert",
      },
    ],
    thomasName: "Thomas",
    thomasNotification: "La PR #231 est prête : CI 14/14, relue, testée. On fusionne ?",
    inboxWho: "Ta boîte de réception, le même jeudi",
    inboxTitle: ["Deux questions.", "Quatorze courriers que tu n'as pas eu à lire."],
    inboxBody:
      "Chaque question arrive avec le plan ou le diff : une seule lecture suffit pour répondre.",
    before: "Avant",
    after: "Après",
    beforeText:
      "Tu donnes un prompt à un agent, tu le surveilles, tu relis, tu testes et tu fusionnes toi-même.",
    afterText: "2 décisions de ta part, de toute la journée.",
    inbox: "Boîte de réception",
    pending: {
      waiting: "en attente",
      loading: "chargement",
      running: "en cours",
      draft: "brouillon",
      idle: "au repos",
      working: "au travail",
    },
    inboxRows: [
      { text: "Plan de #214, session Safari", label: "validé 09:40" },
      { text: "Fusionner la PR #231 dans main ?", label: "en attente" },
      { text: "14 courriers entre bots", label: "réglé" },
    ],
    hugoName: "Hugo",
    hugoNotification: "#226 sera pour Arthur demain matin.",
    teamTitle: "Qui s'en est occupé.",
    teamLead: "Chaque rôle a sa forme, sa couleur et ses compétences.",
    teamBody:
      "Pars de ceux-là, renomme-les, ou écris-en un nouveau : un rôle, c'est quelques fichiers dans ton dépôt.",
    roles: [
      {
        name: "Arthur",
        role: "Développeur",
        text: "Prend une issue, poste un plan, ouvre la pull request.",
        cap: "Compétences",
        rows: [
          { text: "react-forms.md", label: "chargé" },
          { text: "playwright-e2e.md", label: "chargé" },
          { text: "a11y-checklist.md", label: "chargé" },
        ],
      },
      {
        name: "Thomas",
        role: "Relecteur",
        text: "Lit chaque pull request et la renvoie tant qu'elle n'est pas propre.",
        cap: "PR #231, relecture",
        capLabel: "prête",
        rows: [
          { text: "session.ts:42", label: "remarque" },
          { text: "login.spec.ts:18", label: "remarque" },
          { text: "Les deux corrigées", label: "approuvée" },
        ],
      },
      {
        name: "Hugo",
        role: "Chef d'équipe",
        text: "Découpe les issues, les distribue, te dit ce qui bloque.",
        cap: "Tableau",
        rows: [
          { text: "#214 à Arthur", label: "fait" },
          { text: "#219 à Etienne", label: "en cours" },
          { text: "#230 attend une maquette", label: "demande à Camille" },
        ],
      },
      {
        name: "Léa",
        role: "QA",
        text: "Reproduit les bugs et écrit le test qui les aurait attrapés.",
        cap: "Tests",
        rows: [
          { text: "login.spec.ts", label: "+3 tests" },
          { text: "Safari 17.4", label: "reproduit" },
          { text: "cart.spec.ts", label: "passent" },
        ],
      },
    ],
    chatLabel: "Conversation avec Arthur",
    chatMessageHint: "Écrire à Arthur",
    chatFirst:
      "J'ai reproduit #214. Safari perd le cookie parce qu'on le pose après la redirection.",
    planTitle: "Plan pour #214",
    planSteps: [
      "Reproduire sur Safari 17.4",
      "Poser le cookie avant la redirection",
      "Ajouter un test e2e",
    ],
    approve: "Valider",
    approved: "Validé ✓",
    edit: "Modifier",
    chatReply: "ok. demande le test à Léa",
    chatLast: "J'y vais. J'ai écrit à Léa, et Thomas reçoit la PR dès qu'elle est ouverte.",
    chatCaption: "09:38, validation du plan d'Arthur depuis l'app de bureau Yunoo.",
    runsTitle: "Tourne là où est ton code.",
    runsLead: "Ton Mac par défaut, ton serveur quand tu veux qu'ils bossent la nuit.",
    runsBody: "Même équipe, même boîte de réception, où que tu l'ouvres.",
    places: [
      { title: "Ton Mac", text: "L'app de bureau fait tourner toute l'équipe." },
      { title: "Ton serveur", text: "Une commande sur n'importe quel VPS Linux." },
      {
        title: "Dans ton navigateur",
        text: "Ouvre ton serveur Yunoo depuis n'importe quel navigateur.",
      },
    ],
    macRows: [
      { text: "Arthur", label: "au travail" },
      { text: "Camille", label: "au travail" },
      { text: "Léa", label: "terminé" },
    ],
    serverLines: ["curl …/install.sh | sh", "tourne comme un service", "6 bots en ligne"],
    browserRows: [
      { text: "Fusionner la PR #231 ?", label: "en attente" },
      { text: "Lancer la migration 0042 ?", label: "en attente" },
    ],
    endTitle: "Demain à 9 h, c'est à toi de jouer.",
    endBody:
      "Gratuit et open source. Télécharge l'app, connecte-toi à l'abonnement Claude Code ou Codex que tu as déjà, et confie une première issue à ton premier bot.",
    installOnServer: "Installer sur un serveur",
  },
  download: {
    title: "Télécharger Yunoo pour macOS, Windows et Linux | Yunoo",
    description:
      "Télécharge l'app de bureau officielle Yunoo pour macOS, Windows ou Linux, directement depuis la dernière release GitHub.",
    breadcrumb: "Télécharger",
    heading: "Télécharger Yunoo.",
    lead: "Libre et open source, MIT.",
    leadBody: "Chaque version de cette page vient directement de nos releases GitHub.",
    note: "Installe-le sur ton Mac, ou mets l'équipe sur un serveur Linux avec une seule commande.",
    views: {
      mac: {
        status: "macOS sur Apple silicon détecté",
        title: "Yunoo pour macOS",
        body: "L'app de bureau fait tourner toute l'équipe sur ton Mac. Connecte le forfait Claude Code ou Codex que tu as déjà et donne une première issue à ton premier bot.",
        button: "Télécharger pour macOS",
        alt: "Sur un Mac Intel ? {link}. macOS 13 ou plus récent.",
        altLink: "Télécharge la version x64",
        picked: "J'ai choisi la version pour ton Mac. À tout de suite.",
      },
      win: {
        status: "Windows détecté",
        title: "Yunoo pour Windows",
        body: "L'app de bureau fait tourner toute l'équipe sur ton PC. Connecte le forfait Claude Code ou Codex que tu as déjà et donne une première issue à ton premier bot.",
        button: "Télécharger pour Windows",
        alt: "Sur un PC Arm ? {link}. Windows 10 ou plus récent.",
        altLink: "Télécharge la version arm64",
        picked: "J'ai choisi la version pour ton PC. À tout de suite.",
      },
      linux: {
        status: "Linux détecté",
        title: "Yunoo pour Linux",
        body: "L'app de bureau fait tourner toute l'équipe sur ta machine. Connecte le forfait Claude Code ou Codex que tu as déjà et donne une première issue à ton premier bot.",
        button: "Télécharger pour Linux",
        alt: "Tu préfères un paquet ? {link}. x64 uniquement.",
        altLink: "Télécharge le .deb",
        picked: "J'ai choisi la version pour ta machine. À tout de suite.",
      },
      none: {
        title: "Choisis ta plateforme",
        body: "Yunoo tourne sur macOS, Windows et Linux. Choisis ton système ci-dessous, chaque version est un téléchargement direct.",
      },
    },
    allReleases: "Toutes les versions",
    openReleases: "Ouvrir la page des releases",
    latestRelease: "Dernière release",
    forYou: "pour toi",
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
        text: "macOS 13 ou plus récent, Apple silicon et Intel.",
        appleSilicon: "Apple silicon",
        intel: "Intel",
      },
      win: { title: "Windows", text: "Windows 10 ou plus récent, x64.", installer: "installeur" },
      linux: { title: "Linux", text: "AppImage ou .deb, x64." },
    },
    server: {
      title: "Un serveur",
      text: "N'importe quel VPS Linux. L'équipe continue de travailler la nuit.",
      copy: "Copier",
      copied: "Copié",
      stepsTitle: "Ensuite, sur le serveur",
      steps: [
        "Réponds oui quand l'installeur propose de configurer Yunoo, ou lance yunoo up toi-même. Il demande comment tes apps joignent le serveur : Tailscale, SSH ou le réseau local. Pour Tailscale, installe-le et rejoins ton tailnet en root avant de lancer la commande ci-dessus.",
        "Avec Tailscale ou le réseau local, il affiche un lien d'appairage et un QR code. Dans l'app de bureau, ouvre Paramètres → Environnements → Ajouter un environnement et colle le lien.",
        "Avec SSH, il n'y a pas de lien. Dans l'app de bureau, ouvre Paramètres → Environnements → Ajouter un environnement → SSH et saisis yunoo@<ton serveur>.",
      ],
      guide: "Lire le guide complet",
    },
    terminal: "Terminal",
    missingTitle: "Il manque quelque chose ?",
    missingBody:
      "Toutes les versions, leurs checksums et le changelog sont sur la page des releases GitHub.",
    githubReleases: "Releases GitHub",
    readDocs: "Lire la doc",
  },
  privacy: {
    title: "Confidentialité | Yunoo",
    description:
      "Ce que les apps Yunoo gardent sur ton appareil, ce qui reste sur ton propre ordinateur ou serveur, et ce qui part vers d'autres services, comme Expo pour les notifications et les mises à jour.",
    breadcrumb: "Confidentialité",
    heading: "Confidentialité",
    lead: "Yunoo n'a ni compte, ni analyse d'usage, ni publicité.",
    leadBody:
      "Cette page couvre l'app mobile Yunoo (Yunoo Bots sur l'App Store) ainsi que l'app de bureau et le serveur Yunoo. Yunoo est open source : chaque affirmation ici peut être vérifiée dans le dépôt.",
    updated: "Dernière mise à jour le 1er janvier 2027.",
    sections: [
      {
        title: "Comment ça marche",
        paragraphs: [
          "Yunoo est une équipe de bots de code qui tourne sur ton propre ordinateur ou serveur. L'app mobile en est une télécommande. Elle se connecte aux serveurs Yunoo que tu appaires, par Tailscale, ton réseau local ou l'adresse que tu lui as donnée, et à rien qui soit exploité par Yunoo.",
          "Il n'y a ni compte Yunoo, ni cloud Yunoo. Nous ne recevons ni tes messages, ni ton code, ni tes fichiers, ni aucune information qui t'identifie. Expo, qui distribue les mises à jour de l'app mobile, peut nous montrer des totaux, comme le nombre de téléphones sur chaque version.",
        ],
        bullets: [],
      },
      {
        title: "Ce qui reste sur ton téléphone",
        paragraphs: [],
        bullets: [
          "La liste des machines que tu as appairées, et le jeton de session que chacune a remis à l'app, dans le stockage sécurisé du système (le Trousseau sur iPhone, l'Android Keystore sur Android).",
          "Une base locale avec tes préférences et une copie hors ligne des fils et des informations de tes machines, pour que l'app s'ouvre sans attendre. Réglages → À propos → Stockage du client la montre et la vide.",
          "La base et les préférences disparaissent avec l'app. Sur iPhone, le Trousseau peut garder les identifiants des machines après la suppression de l'app. Pour les effacer, retire chaque machine dans l'app avant de la supprimer, ou révoque la session du téléphone sur la machine.",
        ],
      },
      {
        title: "Appareil photo, micro et photos",
        paragraphs: [],
        bullets: [
          "L'appareil photo lit le QR code qui appaire l'app à une machine, et prend les photos que tu joins à un message. L'app ne demande pas l'accès à toute ta photothèque : elle utilise le sélecteur du système, et ne demande que d'enregistrer les images que tu choisis d'enregistrer.",
          "Le micro ne sert qu'à la saisie vocale. La parole est transformée en texte sur ton téléphone quand il le permet (les modèles vocaux locaux sont téléchargés depuis Apple ou Google) ; sinon l'enregistrement va vers ta propre machine, qui le transcrit.",
          "Si tu actives la transcription dans le cloud dans Réglages → Voix, c'est ta propre machine (ni l'app, ni Yunoo) qui envoie l'enregistrement, et des indices de vocabulaire qui contiennent les noms de tes projets, au fournisseur dont tu as saisi la clé d'API : OpenAI, xAI, OpenRouter ou ElevenLabs. Les réglages de la voix le disent à l'endroit où tu l'actives.",
          "Si tu choisis une voix dans le cloud pour la lecture des réponses, ta machine envoie à ce fournisseur le texte à lire.",
        ],
      },
      {
        title: "Ce qui va vers ton ordinateur ou ton serveur",
        paragraphs: [
          "Tout ce que tu fais dans l'app va vers la machine que tu as choisie : tes messages, les images que tu joins, tes décisions et tes réglages. Cette machine est la tienne. De là, l'agent de code que tu as installé (Claude Code, Codex et d'autres) parle à son propre fournisseur, selon les conditions de ce fournisseur. Pour certains fournisseurs, ta machine utilise aussi ta connexion pour demander tes modèles ou tes limites, et recommence d'elle-même. Aucun serveur de Yunoo ne s'interpose.",
          "Une adresse que tu saisis à la main et qui commence par http:// n'est pas chiffrée hors de Tailscale. Ne l'utilise que sur un réseau de confiance.",
        ],
        bullets: [],
      },
      {
        title: "Ce qui va vers des tiers : les notifications",
        paragraphs: [
          "Si tu autorises les notifications, l'app te prévient quand un bot attend une décision ou qu'une pull request est prête. Elles passent par le service de notifications d'Expo, puis par Apple (APNs) sur iPhone ou Google (FCM) sur Android.",
        ],
        bullets: [
          "Ton jeton de notification. Pour l'obtenir, l'app envoie à Expo le jeton natif Apple (APNs) ou Google (FCM) de ton téléphone, avec les identifiants du projet et de l'app Yunoo, et un identifiant d'installation créé sur le téléphone. Elle range ensuite le jeton Expo sur chacune de tes machines avec la plateforme de ton téléphone (iOS ou Android), la langue de l'app (anglais ou français) et les types de notification que tu as choisis.",
          "Dans chaque notification, envoyée par ta machine à Expo : le nom du bot, l'intitulé de la décision (la question que le bot te pose, coupée à 150 caractères) ou le titre de la pull request, le nombre d'éléments en attente, et les identifiants dont l'app a besoin pour ouvrir le bon écran.",
          "Expo transmet la notification à Apple ou à Google, qui la livrent. Leurs politiques de confidentialité s'appliquent à ce qu'ils reçoivent.",
          "Aucun autre texte de message, titre de fil ou code n'est dans une notification.",
          "Pour les arrêter, coupe les deux types dans Réglages → Notifications tant que les notifications sont encore autorisées. Si tu les bloques seulement dans les réglages système du téléphone, il ne les affiche plus mais ta machine peut encore les envoyer à Expo. Retirer une machine de l'app demande à cette machine d'oublier ton téléphone.",
        ],
      },
      {
        title: "Ce qui va vers des tiers : mises à jour, icônes, images et Git",
        paragraphs: [],
        bullets: [
          "Les mises à jour de l'app mobile. Une version installée depuis un store demande à Expo s'il y a une mise à jour à chaque démarrage, la télécharge et l'utilise au démarrage suivant. La demande contient la plateforme, la version native de l'app, la mise à jour qu'elle utilise et un identifiant aléatoire que la bibliothèque de mise à jour d'Expo crée sur le téléphone. Cet identifiant reste le même d'un démarrage à l'autre. Aucun réglage ne permet de couper cette demande.",
          "Les erreurs au démarrage. Si l'app mobile échoue en s'ouvrant, sa demande de mise à jour suivante peut contenir le début du message d'erreur (1 024 caractères au plus) et les identifiants des mises à jour qui ont échoué.",
          "Les icônes de sites. Quand un message, une description de pull request ou un fichier Markdown montre un lien vers un site public, les apps web et de bureau demandent son icône à Google. Google reçoit le nom du site, comme example.com, jamais l'adresse complète. Un site interne sous un domaine public, comme wiki.acme.com, compte comme public. Aucun réglage ne permet encore de couper cette demande.",
          "Les dépôts Git et leurs hébergeurs. Tant qu'une app montre un projet, ta machine récupère sa branche depuis ton dépôt Git distant, toutes les 30 secondes par défaut. Réglages → Maintenance → Activité en arrière-plan → Intervalle de git fetch, mis à 0, l'arrête. Si ta machine est connectée à l'hébergeur, comme GitHub, elle y lit aussi tes pull requests d'elle-même, même sans app ouverte.",
          "Les images d'autres sites. Les images d'un message ou d'une pull request, les photos de profil et les icônes des pages qu'un agent ouvre peuvent être chargées depuis le site qui les héberge, sur le téléphone aussi.",
          "Chacun de ces services voit ton adresse IP, comme n'importe quel site web. La page «\u00a0Data Yunoo sends\u00a0» (en anglais), dont le lien est plus bas, donne la liste complète.",
        ],
      },
      {
        title: "Ce qui n'existe pas",
        paragraphs: [],
        bullets: [
          "Aucune analyse d'usage ni suivi, ni dans les apps ni sur le serveur.",
          "Aucun service de rapport de plantage. La seule erreur que l'app mobile envoie est l'erreur au démarrage décrite plus haut. Apple et Google peuvent te proposer leur propre partage de diagnostics dans les réglages de ton téléphone, ce qui est distinct de Yunoo.",
          "Aucune publicité, aucun identifiant publicitaire, aucune vente de tes données.",
        ],
      },
      {
        title: "L'app de bureau et le serveur",
        paragraphs: [
          "Même principe : pas d'analyse d'usage, pas de compte. En plus des icônes et des images ci-dessus, certaines choses accèdent au réseau d'elles-mêmes, sans identifiant d'installation. L'app de bureau demande à GitHub si une nouvelle version existe, 30 secondes après le lancement puis toutes les 4 heures ; Réglages → À propos → Mises à jour coupe la vérification périodique. Le serveur télécharge les tarifs des modèles (la liste de prix LiteLLM sur GitHub, mise en cache 24 heures). Si Réglages → Maintenance → Mises à jour est activé, le serveur lit aussi sur GitHub une liste de modèles connus et demande aux registres des fournisseurs d'agents si leurs outils en ligne de commande sont à jour. Les demandes plus petites, comme les dictionnaires d'orthographe sur Windows et Linux, sont sur la page «\u00a0Data Yunoo sends\u00a0».",
          "Tu peux aussi envoyer des diagnostics (OpenTelemetry) vers un récepteur à toi, depuis Réglages → Maintenance → Diagnostics. C'est désactivé tant que tu ne le configures pas.",
        ],
        bullets: [],
      },
      {
        title: "Changements et questions",
        paragraphs: [
          "Quand cette page change, la date ci-dessus change avec elle, et l'historique est dans le dépôt. Pour une question, ouvre une issue sur GitHub depuis la page d'assistance. Pour signaler un problème de sécurité, utilise le signalement privé de vulnérabilités de GitHub.",
        ],
        bullets: [],
      },
    ],
    dataLink: "Data Yunoo sends",
    supportLink: "Assistance",
  },
  support: {
    title: "Assistance | Yunoo",
    description:
      "Comment obtenir de l'aide avec Yunoo : les issues GitHub, la documentation et la communauté.",
    breadcrumb: "Assistance",
    heading: "Assistance",
    lead: "Ouvre une issue sur GitHub.",
    leadBody:
      "Yunoo se construit au grand jour et ses mainteneurs lisent les issues. C'est le moyen le plus rapide de les joindre, pour l'app de bureau, le serveur et l'app mobile.",
    cards: [
      {
        title: "Demander de l'aide ou signaler un bug",
        text: "Ouvre une issue. Dis ce que tu as fait, ce que tu attendais, ce qui s'est passé, et ta version de Yunoo (Réglages → À propos sur mobile et sur le bureau). Ne colle ni secrets ni code privé.",
        button: "Ouvrir une issue",
      },
      {
        title: "Lire la documentation",
        text: "L'installation d'un serveur, l'appairage d'un téléphone, Tailscale, les notifications et les questions courantes sont dans le guide utilisateur.",
        button: "Lire la doc",
      },
      {
        title: "Parler aux autres utilisateurs",
        text: "Le serveur Discord est l'endroit où utilisateurs et mainteneurs discutent.",
        button: "Rejoindre le Discord",
      },
      {
        title: "Signaler un problème de sécurité",
        text: "N'ouvre pas d'issue publique. Utilise le signalement privé de vulnérabilités de GitHub, pour que le problème soit corrigé avant d'être public.",
        button: "Signaler en privé",
      },
    ],
    noEmail:
      "Il n'y a pas d'adresse e-mail d'assistance : les issues GitHub sont le canal d'assistance.",
    privacyNote: "Des questions sur tes données ? Lis la page de confidentialité.",
  },
};
