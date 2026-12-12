# Mobile forked dependencies

Change a tarball in this directory through its sources, never with a pnpm patch: `.pnpmfile.cjs` fails the install when `patchedDependencies` names one, since the next tarball would drop the patch without a trace. Native clients need rebuilding whenever either dependency changes.

## `react-native-screens`

Built from [software-mansion/react-native-screens](https://github.com/software-mansion/react-native-screens) with yunoo's patches on top (version `5.0.0-yunoo.N`). Each tarball includes compiled JS, declarations, native source, and `fork.json` recording its version, source commit, and upstream base.

To update, merge the new upstream release and the required patches, bump `5.0.0-yunoo.N`, pin `yunooFork.upstreamCommit` in `package.json`, and pack from a clean checkout with Node 24 and the pinned Yarn:

```sh
yarn pack:yunoo /absolute/path/to/yunoo-board/apps/mobile/deps
```

Replace the old archive, update `apps/mobile/package.json`, and run `vp i`. The same iOS binary supports iPhone, iPad, and Duo; Duo support requires a binary built with the iOS 27.1 SDK (an OTA cannot add native APIs).

## `react-native-enriched-markdown`

Built from [software-mansion/enriched-markdown](https://github.com/software-mansion/enriched-markdown) with yunoo's patches on top (version `1.2.0-yunoo.N`). It carries one commit per change on top of upstream, including [read-aloud text highlighting](https://github.com/software-mansion/enriched-markdown/pull/1218) and the fix for wrapping invalid inline math. Its `fork.json` records the exact source commit and upstream base. React block renderers, signed image sources, the `onLinksChange` link list (`renderers`, `resolveImageSource`, `onLinksChange`), the iOS streaming memory bounds, `onSelectionCopy`, `copyLinksAs` ([#962](https://github.com/software-mansion/enriched-markdown/pull/962)), iOS Copy as Markdown keeping bold spans whole, line breaks in copied table cells written as `<br>` ([#1144](https://github.com/software-mansion/enriched-markdown/pull/1144)), iOS tiled code blocks ([#1238](https://github.com/software-mansion/enriched-markdown/pull/1238)), opaque iOS long-pressed blockquote previews ([#1232](https://github.com/software-mansion/enriched-markdown/pull/1232)), inline link icons ([#1242](https://github.com/software-mansion/enriched-markdown/pull/1242)), and iOS `ui-monospace` resolution ([#1251](https://github.com/software-mansion/enriched-markdown/pull/1251)) are upstream. Other patches still carried by the fork are development-host autolinks ([#961](https://github.com/software-mansion/enriched-markdown/pull/961)) and hash-route link fragments ([mity/md4c#454](https://github.com/mity/md4c/pull/454), arriving through [md4c#7](https://github.com/software-mansion-labs/md4c/pull/7)), `md4cFlags.preserveWindowsPaths`, which keeps backslashes in Windows drive paths in prose ([#1105](https://github.com/software-mansion/enriched-markdown/pull/1105), after [mity/md4c#477](https://github.com/mity/md4c/pull/477)), GitHub's strikethrough rules for `~` ([md4c#6](https://github.com/software-mansion-labs/md4c/pull/6)), `\(…\)` and `\[…\]` math delimiters ([#1043](https://github.com/software-mansion/enriched-markdown/pull/1043), [md4c#4](https://github.com/software-mansion-labs/md4c/pull/4)), and Android measuring text in the span order its view draws it, so code blocks nested in list items no longer make a reply overlap the next message ([#1145](https://github.com/software-mansion/enriched-markdown/pull/1145)).

To replace it, run `yarn install --immutable` and `yarn workspace react-native-enriched-markdown prepare` in the checkout with the patches applied, then `node scripts/pack-yunoo.mjs /path/to/yunoo-board/apps/mobile/deps`. Rebase the patch stack when updating upstream and drop fixes that have landed there. Squash follow-up commits into the patch they fix. Name the archive `react-native-enriched-markdown-<version>.tgz` with the next `1.2.0-yunoo.N`, so each build has a distinct dependency path. Update the tarball path in `apps/mobile/package.json` and `pnpm-workspace.yaml`'s `allowBuilds`, and run `vp i` to update the lockfile.
