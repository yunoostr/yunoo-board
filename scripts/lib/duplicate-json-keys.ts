// A string with the colon that makes it a key, or an object's brace.
const TOKEN = /("(?:[^"\\]|\\.)*")(\s*:)?|[{}]/gu;

/**
 * The keys written twice in one object of a JSON text, at any depth. `JSON.parse` keeps the last
 * one without a word.
 */
export const duplicateJsonKeys = (text: string): ReadonlyArray<string> => {
  const duplicates = new Set<string>();
  const open: Array<Set<string>> = [];
  for (const [token, string, colon] of text.matchAll(TOKEN)) {
    if (token === "{") open.push(new Set());
    else if (token === "}") open.pop();
    else if (string !== undefined && colon !== undefined) {
      const key = String(JSON.parse(string));
      const seen = open.at(-1);
      if (seen?.has(key)) duplicates.add(key);
      seen?.add(key);
    }
  }
  return [...duplicates];
};
