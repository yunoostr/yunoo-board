# Web UI

## Primitives

Controls come from [`components/ui`](../../apps/web/src/components/ui), and those exports own
their look. Pick a `variant` or `size`; do not restyle one with `className`. If none fits and the
look is a generic concept, add a variant to the component; a look that belongs to one feature stays
in that feature's own component, not in `components/ui`. Layout classes (width, flex, margin,
position) belong on the parent. `shadcn/no-restyle` fails lint on violations.

Don't style a raw `<button>`, `<input>`, `<select>`, or `<textarea>` to look like a control a
primitive provides. Raw elements are right when the element isn't that control: semantic rows, tabs,
resize handles, swatches, editor surfaces, anything whose behavior or geometry differs by design.

## Styles

Style with Tailwind classes in the component that renders the element.

- Global CSS, in [`index.css`](../../apps/web/src/index.css) or any other stylesheet, is only for
  what classes on the owning component can't express: generated Markdown or imperative DOM, custom
  elements and shadow roots, animations, runtime theme variables, and browser or Electron
  integration.
- No `style={{ ... }}` or inline `<style>` for static values a class covers. Values computed at
  runtime are fine.
- Theme-only rules use `@variant dark` and `@variant light`, not `.dark` selectors.

## Hover cards

[`ui/preview-card.tsx`](../../apps/web/src/components/ui/preview-card.tsx) holds the timing and the
motion of every hover card (`PREVIEW_CARD_TIMING`, `PREVIEW_CARD_MOTION_CLASS_NAME`); cards that a
tooltip trigger opens read the same values. Don't write a delay at a call site. `PreviewCard` mounts
nothing until its card opens and keeps one card open across the app, so a message can hold hundreds
of triggers. Read a page's details inside the card, never in the trigger.

## Links in a message

Inside `LinkBadges` (the timeline's rows), `ChatMarkdown` draws a link with
[`LinkBadge`](../../apps/web/src/components/chat/LinkBadge.tsx), or as `ChosenTextLink` when its
author wrote their own text. Elsewhere links look as before.

- `linkBadgeTarget` in
  [`linkBadges.ts`](../../packages/client-runtime/src/linkBadges.ts) decides what an address is from
  its real host alone. Addresses come from agents and web pages: never show the message's own text as
  a badge's name.
- Showing a badge must not reach Linear or a source control host. Linear names come from the server's stored
  copies through `linear.lookup`, one call for all the links that appear together.
- A self-hosted address becomes a pull request badge only when a project's known repository matches it.
  A project without one matches any host, so its links keep their real domain.
- The frame always fits its name. A name known when the message is drawn is drawn as it is. One that
  comes later goes through `drawLateName`
  ([`lateLinkNames.ts`](../../apps/web/src/components/chat/lateLinkNames.ts)), which keeps the
  paragraph's height: the list remembers the height of the messages it unmounts. Pass `place` to a
  badge whose name can come late, so the message comes back as it was.
- A badge shows another text than the message has. Code that works on the message's text reads the
  link from `writtenLinkOf`, then applies the rule its other half uses: `linkFindText` for thread
  find (the server counts with it), `readAloudLinkText` for read aloud.
- Everything in a badge stays inline-level. A block, flex or absolutely positioned box inside it cuts
  a triple-click selection short.
- The composer shows the same badges ([`composer-link-badges.ts`](../../apps/web/src/composer-link-badges.ts),
  node `composer-link`). A badge stands for the address as written: turning text into a badge, or back,
  never changes the draft's text, and is its own undo step. `markdownBareLinks` finds the addresses with
  the parser of the sent message, so both show the same links. `buildTiptapContent` makes badges only
  with `links: true`.
- "#" finds Linear issues through `linear.searchIssues`, which answers from the server's stored copies.
  An account without one gets its first read from Linear, shared with the Linear page and started once:
  the answer says `isReading`, and a second call with `waitForCopies` returns when that read ends.
- In the "#" menu the first row shown for a query stays highlighted when the slower source answers.
- `--link-badge-corner` in `index.css` sets the corners and the side margins together.

## Animation

No continuously repainting animations: they saturate the GPU on high-refresh displays.

## Composition

The composer banners are the reference.

- [`ComposerBanner.tsx`](../../apps/web/src/components/chat/ComposerBanner.tsx) exports one object
  of small slots. Slots own their classes, take `className`, and spread the rest of their props,
  merging classes with `cn`. Variants and density are props on `Root`. A slot that needs a control
  renders `Button`.
- [`ComposerBannerStack.tsx`](../../apps/web/src/components/chat/ComposerBannerStack.tsx) composes
  the slots and owns only stack behavior: priority, expand and collapse, dismiss transitions.

Build new UI the same way. Compose or extend a component instead of copying its markup and classes.
When a call site repeats a treatment another one already uses, make it a variant or a slot on the
shared component. A new composer banner or notice uses the `ComposerBanner` slots.

## Handlers in large components

V8 gives every closure created in one render a single shared scope. A memoized handler keeps
the scope of the render that created it, and that scope holds the other memoized values of that
render. When handlers in one component change at different times, each keeps an older scope that
holds older handlers, and old renders, with their server config and thread data, stay in memory
for as long as the component is mounted. React Compiler's memoized closures do the same.

In large, long-lived components such as `ChatView` and `ChatComposer`, write handlers as plain
functions and wrap them with [`useStableCallback`](../../apps/web/src/hooks/useStableCallback.ts)
only where they leave the component: props, hook dependency arrays, and effect or memo bodies.
Calls inside the component keep the plain function, so work that resumes after an `await` still
acts on the render it started in. A function that a child calls during render, or after an
`await`, comes from a module-level factory memoized on its inputs, so its closure keeps only
those inputs.

## What a bot shows

A bot leads the user to its work from its own chat, with a card and, for most tools, a small floating
view. Showing writes nothing but the card, starts nothing and never takes the keyboard.

- **The card is a `shown` item of the conversation**, with a name and a target for each tool
  (`OrchestrationV2ShownTarget`). It is written by the server, once for each thing in a turn. An app
  that does not know a target keeps the name and asks for an update.
- **The browser needs no `show`.** `preview_open` and `preview_navigate` leave a card for each page
  ([`PreviewCards`](../../apps/server/src/preview/PreviewCards.ts)); a click inside a page leaves
  none. The card holds the tab while the bot has that page in it, then only the address. No name or
  password of an address is kept. Past four pages in a turn, the first ones stay with its work.
- **The rest goes through the `show` tool**
  ([`toolkits/show`](../../apps/server/src/mcp/toolkits/show)): a file, the changes, a terminal of
  the thread or a pull request. It only takes what the bot may read by itself. A bot without full
  access shows the files of its folder; a protected one those its account can read.
- **[`ShownTool`](../../apps/web/src/components/shown/ShownTool.tsx) says what a target is and how to
  open it**, for the card and for the floating view alike. What is gone has a sentence instead of a
  way: an address can always be opened again, a terminal is never started.
- **The floating view of these four is their name**, in the window of the floating browser
  ([`shownMiniView.ts`](../../apps/web/src/components/shown/shownMiniView.ts)). It comes in front
  once each time something is shown. Closed by hand, it comes back for another thing or another turn.
- **The link setting is for links.** A card opens in Yunoo even when links go to the computer's
  browser.

## Thread pop-out windows

A pop-out is an empty `about:blank` window that the main page draws into with a React portal
([`ThreadPopoutHost.tsx`](../../apps/web/src/components/ThreadPopoutHost.tsx)). It is not a second
client: the chat stays in the main page's React tree, so it shares that page's connections, atoms,
drafts and pending sends, and there is nothing to keep in sync between windows. The main window
shows a placeholder for a popped-out thread, so a thread has one editor.

It is desktop only. All of the app's code runs in the main page, and Chromium stops the frames,
timers and resize observers of a page that is covered, minimized or in a background tab, which
freezes every pop-out that page draws. The desktop main process turns background throttling off
for the main window while a pop-out is open. A browser has no such switch.

The code runs in one window and the nodes live in another, so:

- The pop-out's document makes its nodes with the main document's `createElement` and similar
  methods, so nodes that React or a library makes stay instances of the main window's `Element`, and
  `instanceof` checks keep working. Markup parsed from `innerHTML` and events do not: a key pressed
  in a pop-out is a `KeyboardEvent` of that window. Key routing uses `isElementOfAnyWindow()`.
- The globals `window` and `document` are the main window's. Code a pop-out can show reads sizes,
  selection, focus and listeners from `useOwnerWindow()` or from an element's `ownerDocument`.
  A shortcut scope a pop-out registers passes its window as `view`.
- Every portal mounts in `usePortalContainer()`. The `components/ui` popups already do. A bare
  `createPortal(…, document.body)` opens in the main window.
- Toasts and the dialog hosts in the root route stay in the main window.

## React Compiler

The compiler memoizes a component or hook only when it can prove the code follows React's rules.
Anything it can't prove, such as reading a ref during render or calling `setState` from an effect,
makes it skip the whole function without a build error. Lint reports each skip as a
`react(...)` warning with the note "React Compiler skipped optimizing this component or hook".

Every file under `apps/web/src` must compile. Lint makes those rules errors there, and
`yunoo/no-manual-memo` rejects `useMemo` and `useCallback`, which the compiler makes redundant;
no upstream rule bans them outright. It also rejects `"use memo"`. The compiler withholds a cache
scope when a value reaches plain function calls on both sides of a hook call. A `"use memo"`
helper forces one, but hides the ordering problem. Fix the order instead: plain uses of a value go
before the hook, or the helper is inlined. A `use*` helper that calls no hook is compiled as a
plain function and caches nothing, so a derived-value helper reads its source hook itself instead
of taking the value as an argument. `yunoo/no-hookless-use-function` rejects a `use*` function
that calls no hook. Lint misses some bailouts, notably `try` with `finally` and
`throw` inside `try`, so [`reactCompilerCoverage.test.ts`](../../apps/web/src/reactCompilerCoverage.test.ts)
compiles every file and fails on any skip. Async handlers rarely need `try`: an
atom command settles into a result, so cleanup can follow the `await`. `useStableCallback` still
marks handlers that leave a large component, as described above.
