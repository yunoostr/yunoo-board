import { SKILL_CATEGORIES, type SkillCategory } from "@yunoo/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parse as parseYaml } from "yaml";

import { repairClaudeFrontmatter } from "../provider/Drivers/ClaudeSkills.ts";

// Decoding: a header is any YAML; each field is taken on its own when it is a string.
const HeaderFields = Schema.Record(Schema.String, Schema.Unknown);
const decodeHeaderFields = Schema.decodeUnknownOption(HeaderFields);

export interface SkillFrontmatter {
  readonly name?: string;
  readonly description?: string;
  readonly category?: string;
  /** The header opens but does not close, or does not parse. */
  readonly broken?: "unclosed" | "invalid";
  /** `name` or `description` is there but is not text. */
  readonly mixed?: true;
  /** The header parses only once its `key: a: b` scalars are quoted, as Claude Code does. */
  readonly repaired?: true;
}

/**
 * The `name`, `description` and `category` of a SKILL.md header. A missing header reads empty. A
 * field of another type is left out while the others are kept.
 */
export const readSkillFrontmatter = (text: string): SkillFrontmatter => {
  if (!/^---\r?\n/.test(text)) return {};
  const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  if (header === undefined) return { broken: "unclosed" };
  const parse = (yaml: string) => {
    try {
      return Option.some(parseYaml(yaml));
    } catch {
      return Option.none();
    }
  };
  const strict = parse(header);
  const repaired = Option.isNone(strict);
  const parsed = Option.orElse(strict, () => parse(repairClaudeFrontmatter(header)));
  if (Option.isNone(parsed)) return { broken: "invalid" };
  const fields = decodeHeaderFields(parsed.value);
  if (Option.isNone(fields)) return { broken: "invalid" };
  const keys = ["name", "description", "category"] as const;
  const field = (key: (typeof keys)[number]) => {
    const value = fields.value[key];
    return typeof value === "string" ? { [key]: value } : {};
  };
  // Only the two fields a bot's sheet reads, as on main, where a `null` one failed the whole
  // header too: `null` counts as not text on purpose.
  const mixed = (["name", "description"] as const).some(
    (key) => fields.value[key] !== undefined && typeof fields.value[key] !== "string",
  );
  return {
    ...field("name"),
    ...field("description"),
    ...field("category"),
    ...(mixed ? { mixed: true } : {}),
    ...(repaired ? { repaired: true } : {}),
  };
};

export const skillMarkdown = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n# ${name}\n\n`;

// A word ending in `*` matches as a prefix, any other matches whole or with an `s`. Ties go to the
// category listed first, the narrower one.
const CATEGORY_WORDS: ReadonlyArray<readonly [SkillCategory, string]> = [
  [
    "security",
    "faille* sécurité security secret* clé vuln* menace* threat* password* cve pentest* xss injection*",
  ],
  ["mobile", "mobile ios android expo simulat* émulat* emulat* swift* kotlin"],
  [
    "data",
    "donnée* data sql csv chiffre* graphique* chart* graph tableau* table* tableur* spreadsheet* excel xlsx notebook* pdf facture* invoice* statist* index* requête* query* queries migration* database* metric* dashboard* analytic*",
  ],
  [
    "design",
    "design* visuel* visual* interface* ui ux maquette* mockup* capture* screenshot* anim* typo* couleur* color* colour* jeton* token* accessib* a11y tailwind shadcn image* logo* vidéo* video* miniature* thumbnail* sous-titre* subtitle* caption* montage* écran* screen* motion css figma font*",
  ],
  [
    "research",
    "cherche* recherche* search* research* source* enquête* investigat* concurren* competitor* entretien* interview* évaluat* evaluat* compar* rapport* report* benchmark*",
  ],
  [
    "projects",
    "issue* tâche* task* projet* project* standup retro* rétro* réunion* meeting* triage équipe* team* brief* délégu* delegat* plan planning bot dispatch* semaine* week* sprint* roadmap* ticket* linear jira mémoire memory workflow*",
  ],
  [
    "writing",
    "texte* text rédig* écri* writ* doc docs documentation readme traduc* tradui* translat* i18n tone newsletter* e-mail* email* mail glossaire* glossary style landing prix pricing seo copy copywriting prompt* résum* summar* présentation* presentation* slide* mermaid portable répond* reply blog* article* post",
  ],
  [
    "code",
    "code coding test* tdd bug* debug* diff pr refactor* typescript javascript react hook api regex python script* bash commit* rebase ci git changelog release* playwright e2e deploy* docker worker terraform k8s kubernetes pod cron log cloudflare wrangler serveur server* infra* rollback version* perf* astro seed review* relecture revue lint* build* sdk cli backend devtools débogue journaux",
  ],
];

const CATEGORY_PATTERNS = CATEGORY_WORDS.map(
  ([category, words]) =>
    [
      category,
      new RegExp(
        `(?<![\\p{L}\\d])(?:${words
          .split(" ")
          .map((word) => (word.endsWith("*") ? word.slice(0, -1) : `${word}s?(?![\\p{L}\\d])`))
          .join("|")})`,
        "giu",
      ),
    ] as const,
);
const isCategory = (value: string): value is SkillCategory =>
  SKILL_CATEGORIES.some((category) => category === value);

/** A hand choice, then the header's `category`, then the words of the name and description. */
export const skillCategory = (input: {
  readonly name: string;
  readonly description: string;
  readonly chosen?: string | undefined;
  readonly declared?: string | undefined;
}): SkillCategory => {
  for (const given of [input.chosen, input.declared?.trim().toLowerCase()]) {
    if (given !== undefined && isCategory(given)) return given;
  }
  const text = `${input.name.replace(/[-_:]/g, " ")} ${input.description}`;
  let best: SkillCategory = "other";
  let bestScore = 0;
  for (const [category, pattern] of CATEGORY_PATTERNS) {
    const score = text.match(pattern)?.length ?? 0;
    if (score > bestScore) [best, bestScore] = [category, score];
  }
  return best;
};
