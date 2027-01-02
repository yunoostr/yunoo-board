import type { Messages } from "./en";

export const fr: Messages = {
  layout: {
    defaultTitle: "Yunoo",
    defaultDescription:
      "Yunoo fait travailler une équipe de bots IA avec l’abonnement Claude ou Codex que vous avez déjà. Gratuit et open source, pour macOS, Windows, Linux et votre serveur.",
    socialImageAlt:
      "Une maison vue en coupe, avec un bot au travail dans chaque pièce, à côté de la phrase : There’s a team living in your computer.",
    homeLabel: "Accueil Yunoo",
    menu: "Menu",
    docs: "Docs",
    changelog: "Nouveautés",
    privacy: "Vie privée",
  },
  home: {
    title: "Yunoo, une équipe de bots IA sur votre ordinateur",
    heroTitle: "Une équipe {n}vit {t}dans votre {n}ordinateur.",
    heroLead:
      "Yunoo fait travailler une équipe de bots IA avec l’abonnement Claude ou Codex que vous avez déjà.",
    downloadForMac: "Télécharger pour macOS",
    downloadForWindows: "Télécharger pour Windows",
    downloadForLinux: "Télécharger pour Linux",
    seeDownloads: "Télécharger",
    sourceLink: "Lire le code",
    houseLabel:
      "Une maison vue en coupe. Dans chaque pièce, un bot travaille : l’un écrit, l’un code, l’un relit, l’un distribue le travail. Un dossier passe de l’un à l’autre par l’ascenseur.",
    roles: {
      marin: "écrit",
      felix: "code",
      colette: "annonce",
      nour: "relit",
      paul: "gère les stocks",
      zoe: "distribue le travail",
      ines: "Ines dessine",
    },
    handoff: {
      title: "Ils se passent le travail",
      text: "Un bot code, un autre relit, et vous recevez le résultat.",
      steps: [
        {
          who: "Zoé",
          verb: "confie",
          time: "09:05",
          message: "Ajoute une page d’inscription{more}.",
          more: " au cours du soir",
        },
        {
          who: "Felix",
          verb: "demande à Nour",
          time: "10:47",
          message: "C’est prêt. Tu peux vérifier ?",
          more: "",
        },
        {
          who: "Nour",
          verb: "répond",
          time: "11:20",
          message: "Tout est bon. On peut fusionner.",
          more: "",
        },
      ],
      status: "Prête à fusionner",
      pullRequest: "Inscription au cours du soir",
      approved: "Approuvée par Nour",
      merge: "Fusionner",
    },
    inbox: {
      title: "C’est vous qui décidez",
      text: "Questions, accords et pull requests vous attendent au même endroit.",
      windowTitle: "Boîte de réception",
      windowLabel: "Exemple de la boîte de réception de Yunoo",
      forYou: "À vous",
      question: "Envoyer l’annonce à 42 personnes ?",
      context: "Nour l’a relue, et l’affiche est jointe.",
      answers: [
        { label: "Envoyer", effect: "Elle part maintenant.", done: "Envoyée" },
        { label: "Attendre lundi", effect: "Elle part à 9 h.", done: "Ce sera lundi" },
      ],
      next: {
        question: "Quel prix pour les enfants ?",
        context: "La page est prête, il manque cette ligne.",
        answers: [
          { label: "12 €", effect: "La moitié du prix adulte." },
          { label: "24 €", effect: "Le même prix qu’un adulte." },
        ],
      },
    },
    memory: {
      title: "Ils se souviennent",
      text: "Chaque bot prend des notes et les relit avant la tâche suivante.",
      notes: [
        { text: "Les prix sont toujours TTC", date: "14 décembre" },
        { text: "Photos du site : 400\u00a0Ko au plus", date: "20 décembre" },
      ],
    },
    automations: {
      title: "Le travail démarre seul",
      text: "Chaque lundi, sur un nouveau ticket, ou quand un service appelle.",
    },
    design: {
      title: "Demandez un écran",
      text: "Comparez trois idées, puis commentez celle que vous gardez.",
      windowLabel:
        "Trois idées de page d’inscription côte à côte. Un commentaire demande un pot plus gros, et Ines répond que c’est fait.",
      file: "Atelier de poterie",
      page: "Page d’inscription",
      potIdea: "Le pot d’abord",
      dateIdea: "La date d’abord",
      teacherIdea: "La prof d’abord",
      potTitle: "Cours du soir",
      potText: "Le mardi, 19 h",
      potButton: "S’inscrire",
      day: "Mar",
      hour: "19 h",
      seats: "Dix places.",
      clothes: "Venez en vieux vêtements.",
      dateButton: "Réserver ma place",
      teacherTitle: "Avec Ada",
      teacherText: "Son four, votre bol.",
      teacherButton: "Rejoindre le cours",
      comment: "Le pot peut être plus gros ?",
      reply: "C’est fait. Le bouton reste où vous l’avez mis.",
    },
    spaces: {
      title: "Une maison par projet",
      text: "Les bots n’écrivent qu’aux bots du même espace.",
      studio: "Poterie",
      side: "Projet perso",
      home: "Maison",
    },
    plan: {
      title: "Votre abonnement suffit",
      text: "Les bots tournent avec Claude, Codex ou OhMyPi.",
    },
    source: {
      title: "Gratuit et open source",
      text: "Lisez le code, changez-le, faites tourner le vôtre.",
    },
    places: {
      computer: { title: "Votre ordinateur", text: "Installez l’app et commencez." },
      server: {
        title: "Votre serveur",
        text: "Les bots travaillent même quand votre ordinateur est fermé.",
      },
      phone: {
        title: "Votre téléphone",
        text: "Répondez depuis le navigateur.",
        asks: "Paul demande",
        question: "Commander 40 kg d’argile pour lundi ?",
        yes: "Oui, commander",
        no: "Pas cette semaine",
      },
    },
    downloads: {
      title: "Installez l’équipe.",
      mac: {
        title: "macOS",
        text: "macOS 13 ou plus récent",
        main: "Apple silicon",
        other: "Intel",
      },
      win: {
        title: "Windows",
        text: "Windows 10 ou plus récent",
        main: "Intel ou AMD",
        other: "Arm",
      },
      linux: { title: "Linux", text: "x64 uniquement", main: "AppImage", other: ".deb" },
      buttonLabel: "Télécharger pour {system}, {build}",
      server: {
        title: "Serveur",
        text: "Ubuntu 24.04 ou Debian 12",
        copy: "Copier",
        copied: "Copié",
      },
    },
    faq: {
      title: "Avant d’installer",
      questions: [
        {
          question: "Pourquoi ne pas utiliser Claude Code ou Codex ?",
          answer:
            "Yunoo les fait tourner pour vous. Il ajoute des bots avec un nom et une mémoire, qui se passent le travail, et une boîte de réception pour vous.",
        },
        {
          question: "Ça marche avec mon abonnement ?",
          answer:
            "Oui, avec Claude et Codex. Une clé API marche aussi. Les conditions de votre fournisseur s’appliquent : lisez-les avant de lancer plusieurs bots.",
        },
        {
          question: "Combien coûte Yunoo ?",
          answer:
            "Rien. Yunoo est gratuit et open source. Vous payez seulement votre fournisseur d’IA.",
        },
        {
          question: "Mon code passe-t-il par vos serveurs ?",
          answer:
            "Non. Il va de votre ordinateur au fournisseur d’IA que vous choisissez. Yunoo n’envoie aucune donnée d’usage.",
        },
        {
          question: "Un bot peut-il agir sans demander ?",
          answer:
            "Oui, par défaut. Pour chaque bot, vous pouvez choisir qu’il demande à chaque fois, ou seulement pour les actions risquées.",
        },
        {
          question: "Et si mon ordinateur est éteint ?",
          answer:
            "Les bots continuent si Yunoo tourne sur un serveur. Vous répondez depuis le navigateur de votre téléphone.",
        },
      ],
      more: "Lire toute la FAQ",
    },
    bell: {
      title: "Sonnez, ils sont là.",
      hello: "Bonjour !",
      ring: "Sonner à la porte",
    },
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
      win: {
        title: "Windows",
        text: "Windows 10 ou plus récent, Intel, AMD et Arm.",
        intel: "Intel ou AMD",
        arm: "Arm",
      },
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
