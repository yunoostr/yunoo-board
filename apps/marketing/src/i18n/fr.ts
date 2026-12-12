import { en, type Messages } from "./en";

export const fr: Messages = {
  layout: {
    defaultTitle: "yunoo",
    defaultDescription:
      "Une équipe de bots de code qui ont un nom, un métier et des compétences. Ils planifient, écrivent, relisent et testent, et ne vous apportent que les décisions.",
    socialImageAlt:
      "yunoo, avec ses six bots tout ronds à côté de la phrase : Hand them an issue at nine. Read the PR at six.",
    homeLabel: "Accueil yunoo",
    docs: "Docs",
    download: "Télécharger",
    language: "Langue",
    mitLicensed: "Licence MIT",
    navDay: "La journée",
    navTeam: "L'équipe",
    changelog: "Changelog",
    releases: "Versions",
    license: "Licence",
    product: "Produit",
    bots: "Bots",
    source: "Source",
    roleDeveloper: "Développeur",
    roleReviewer: "Relecteur",
    roleTeamLead: "Chef d'équipe",
    roleQa: "QA",
    about: "Une équipe de bots de code sur votre Mac ou votre serveur. Bureau, web et téléphone.",
    openSource: "Licence MIT. Construit au grand jour.",
  },
  home: {
    ...en.home,
    title: "yunoo | Une équipe de code qui vit sur votre machine",
    description:
      "Une équipe de bots de code qui ont un nom, un métier et des compétences. Ils planifient, écrivent, relisent et testent, et ne vous apportent que les décisions.",
  },
  download: {
    title: "Télécharger yunoo pour macOS, Windows et Linux | yunoo",
    description:
      "Téléchargez l'app de bureau officielle yunoo pour macOS, Windows ou Linux, ou les apps iOS et Android.",
    breadcrumb: "Télécharger",
    heading: "Télécharger yunoo",
    channelLabel: "Canal de publication",
    stable: "Stable",
    nightly: "Nightly",
    intelNote: "Sur un Mac Intel ? {link}.",
    intelLink: "Téléchargez la version x64",
    armNote: "Sur ARM ? Téléchargez le {deb} ou l'{appimage} arm64.",
    mobile: "Mobile",
    iphoneIpad: "iPhone et iPad",
    terminal: "Terminal",
    tryOnce: "Ou essayez-le sans rien installer :",
    allBuilds: "Toutes les versions sont sur la {link}",
    releasesPage: "page des releases GitHub",
    builtAgo: "Compilé {age}",
    releasesFallback: "Versions",
  },
};
