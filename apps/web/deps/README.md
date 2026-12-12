The Words tarball is a build of [pierrecomputer/pierre](https://github.com/pierrecomputer/pierre) with yunoo's patches on top. Its `fork.json` records the upstream base commit and the source commit it was built from. The patches add opt-in options, all off by default so default output stays byte-identical to upstream:

- `singleTilde: false`: only `~~` strikes.
- `windowsPaths`: backslashes in Windows drive paths stay.
- `codeMeta`: code fence info after the language becomes `data-meta`.
- `sourcePositions`: `data-sourcepos` byte ranges on list items, links, images, code blocks, math and directives.
- `directives`: the named remark-directive text and leaf directives.
- `escapeHtml`: raw HTML renders as escaped text.
- `leadingWhitespace`: spaces typed at the start of paragraph lines show, in `data-leading-whitespace` spans.
- `texDelimiters`: with `math`, `\(…\)` and `\[…\]` are math, as yunoo's llm-math reads them.
- `autolinkBoundaries`: end ASCII bare URLs before CJK/Arabic punctuation and keep trailing `_`/`~` when not closing emphasis.

To replace it, check out the upstream base from `fork.json`, apply the patches above, bump `packages/words/package.json` to the next `0.2.2-yunoo.N`, update `fork.json`'s `source`, then run `moon run words:build` (or `node scripts/build.ts && tsdown`) and `npm pack` in `packages/words`. Name the archive `pierre-words-<version>.tgz`, delete the old one, update the path in `apps/web/package.json`, and run `vp i`. Keep `LICENSE.md` and `NOTICE.md` in the package: Words is Apache-2.0.

Change the Words sources, never with a pnpm patch: the next tarball would drop the patch without a trace.
