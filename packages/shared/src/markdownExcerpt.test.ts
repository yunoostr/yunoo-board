import { expect, it } from "vite-plus/test";

import { markdownExcerpt } from "./markdownExcerpt.ts";

it("reads a bot report as one line, without markup, links cut to their domain", () => {
  expect(
    markdownExcerpt(
      "Article neuf **B004**.\n\n- Aperçu : https://www.countact.fr/fr/blog/preview/erp\n- Studio : [le post](https://countact.fr/studio/post)\n- Requête : `vérifications ERP`",
    ),
  ).toBe("Article neuf B004. Aperçu : countact.fr Studio : le post Requête : vérifications ERP");
});

it("keeps a line without markdown as it is", () => {
  expect(markdownExcerpt("Je garde 14 jours de logs ?")).toBe("Je garde 14 jours de logs ?");
});

it("keeps text that looks like HTML", () => {
  expect(markdownExcerpt("Do I delete <Foo> and rename Promise<void>?")).toBe(
    "Do I delete <Foo> and rename Promise<void>?",
  );
});

it("cuts an address without protocol to its domain too", () => {
  expect(markdownExcerpt("Preview on www.acme.dev/blog/preview/b004 now")).toBe(
    "Preview on acme.dev now",
  );
});
