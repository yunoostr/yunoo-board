import type { AppCategory } from "@yunoo/contracts";

/**
 * Composio gives an app any of a hundred or more labels ("scheduling & booking", "ai web
 * scraping"). Each is read for the words that place it in the Atelier's own categories; one that
 * says nothing (such as "education") places the app nowhere, and search still finds it.
 */
const WORDS: ReadonlyArray<readonly [AppCategory, RegExp]> = [
  ["code", /developer|\bcode\b|coding|hosting|server|it operations|devops|app builder|website/],
  ["projects", /project|\btasks?\b|product management|time tracking|issue tracking/],
  [
    "messages",
    /\bemail\b(?! (newsletter|marketing))|\bchat\b|messag|\bsms\b|phone|notification|communication|conferenc|customer support|collaboration/,
  ],
  [
    "docs",
    /document|\bfiles?\b|\bnotes?\b|signature|storage|knowledge|\bpdf\b|spreadsheet|\bforms\b/,
  ],
  ["design", /design|image|photo|graphic|video(?! conferenc)/],
  [
    "data",
    /\bdata|analytic|intelligence tools|business intelligence|spreadsheet|dashboard|scraping/,
  ],
  ["sales", /\bsales\b|\bcrm\b|contact|\bleads?\b|commerce|proposal/],
  ["marketing", /marketing|social media|newsletter|drip|\bads\b|advertis|\bseo\b|survey|reviews/],
  ["finance", /financ|accounting|payment|invoice|banking|billing|\btax|crypto|expense|fundrais/],
  ["calendar", /calendar|scheduling|booking|\bevents?\b|meeting|appointment/],
  ["ai", /\bai\b|artificial intelligence|machine learning|transcription|speech|model context/],
  ["automation", /(?<!marketing )automation|workflow|integration|internet of things/],
  ["security", /security|identity|password|authentication|compliance/],
];

export const appCategories = (labels: ReadonlyArray<string>): ReadonlyArray<AppCategory> => {
  const texts = labels.map((label) => label.toLowerCase());
  return WORDS.filter(([, words]) => texts.some((text) => words.test(text))).map(
    ([category]) => category,
  );
};
