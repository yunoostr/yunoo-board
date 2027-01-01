# Design

A design file is a tree of elements (pages, frames, shapes, text) that a person and an agent draw in
together. It is on unless someone turns it off in Settings, Labs (`designEnabled`): while it is off, the
server refuses every read and every change. A client looks at the server's `design` capability first,
since a server from before Design does not send the setting. The format is in
[`design.ts`](../../packages/contracts/src/design.ts), the service in
[`DesignFiles.ts`](../../apps/server/src/design/DesignFiles.ts).

## One way to change a file

Every change is a batch of operations through `DesignFiles.apply`, whoever makes it. Do not add a
second way in: conflicts, limits, rights, undo and the live updates all rest on this one.

- **Each element has its own version.** Two people can change two elements at once. A batch made on
  an old version is refused whole, with what is there now. Deleting an element also names the
  revision the caller saw, so nobody deletes work inside a frame that they have not seen.
- **A batch id is known for as long as its file exists.** A client that lost the answer sends the
  same batch again and gets the first result. The journal drops what a batch replaced once it is old;
  it never drops the id.
- **Lists are maps with ids.** Fills, strokes, effects and text runs are patched entry by entry, and
  settings the server does not know are kept. An older client therefore cannot erase what it does not
  understand. Do not add an array to an element's settings.
- **`DESIGN_FORMAT` goes up when an older server would damage the file.** A server opens a newer
  format and refuses to write to it. A new optional setting does not need a new format.
- **Order keys can be equal** when two clients insert at the same place. Sort with
  `compareDesignSiblings`, which settles a tie by id, on the server and on the screen alike.

## The versions of a file

A version is a name and a place in the journal, in
[`designVersions.ts`](../../apps/server/src/design/designVersions.ts). It is not a copy: an old
drawing is the present one with what `design_changes` replaced since put back. Nothing runs in the
background, and nothing is recorded while Design is off.

- **One request to a bot is one version**, however long the bot works on it: its changes are known by
  the run of its thread, a background subagent's included. The name is the first line of the request.
- **A series of changes by hand is one version.** It ends after 5 minutes without a change, after 30
  minutes in all, or as soon as another version begins. So the drawing a person left when they asked
  a bot for something is always in the list.
- **Restoring is a batch like any other**, with the elements' own ids, saved whole. The caller names
  the last revision the person saw. An element changed since is a conflict, and nothing is done:
  restoring never undoes work nobody has seen. Restoring and copying are each a version of their own,
  and nobody's version goes on past them.
- **The oldest goes first, by one revision for everything**: what batches replaced, the elements
  deleted by then and the versions that need them. That happens after 30 days and 1,000 batches, or
  past 64 MB or 500 versions. The present drawing is not in the history, so it cannot be forgotten,
  and 64 MB is twice the largest file, so the version before it fits too.
- **A thread's versions end when its pages join a project.** Each was a whole file, which the
  project's never was. The project's own versions stay, and the pages that came are one more.
- **An older server that writes to the file knows no versions.** What it drew is named with the next
  change (`earlier`).

## The files beside a design

An element never holds an image or a font, only its `asset`: the SHA-256 of a file kept beside the
design.
[`DesignAssets.ts`](../../apps/server/src/design/assets/DesignAssets.ts) keeps those files in
`design-assets` in the state folder, once each, and `design_assets` says which design holds which.

- **A file has a use, and each use its own check** (`CHECKS`). What the bytes say decides, never the
  name or the announced type. Sizes are read from the headers, before anything is decoded.
- **An image is written again from the parts that draw it**
  ([`designImage.ts`](../../packages/shared/src/designImage.ts)). When and where a photo was taken is
  left out with its thumbnail, and an animation keeps its first picture. The browser runs the same
  code to say at once what is wrong; the server's answer is the one that counts.
- **Every setting that names a file is called `asset`.** `apply` finds them by that name and refuses
  one that the design does not hold.
- **A file is read through a signed asset URL**, made only for who may read that design.
- **What is of no use is deleted after 30 days.** Elements, deleted ones and the journal all count as
  uses, so an undo or an old version finds its images. `apply` clears the wait in its own transaction,
  so a sweep cannot delete what was just placed.
- **A copy names the design it was made in** (`from`), and pasting it in another one takes the files
  from there first. On another server they cannot be taken, and the panel says so.
- **A server from before these files moves a thread's pages without them.** The journal tells which
  thread joined which project, so `mendJoinedAssets` copies what is missing before any row is moved or
  deleted. And no file leaves the disk while an element of any design names it.

## Whose file it is

A project has one file, shared by its threads. All threads without a project share one hidden scratch
project, so their file belongs to the thread instead. `DesignFiles` recognizes the scratch project by
its folder and fails when it cannot tell: a wrong "no" would show one thread's drawings to the others.

- A thread that gets a project takes its pages along, with the same ids. This happens when the thread
  moves, when it is opened and at startup, whichever comes first. Whoever has the thread open is
  then shown the project's file, even when nothing was drawn before.
- **What a bot delegates is drawn in the file of the thread that asked.** From a helper's thread,
  `askedIn` climbs as long as the thread is a `subagent` of a live thread of the same bot. A copy of a
  thread, one launched apart and one of another bot each keep their own file. Pages that a helper has
  in a file of its own join the asking thread's, as they would join a project's.
  The climb stops at a deleted thread: what was delegated below it then has a file of its own, even
  when the first thread is still there. Joining ends the helper's own versions, and the review of the
  comments its bot answered there; the pages and what they hold stay.
- Deleting a thread deletes its own file, never its project's nor that of the thread that asked.
- Deleting a project keeps its file in the database, out of reach.

**What a person locked is out of a bot's reach**: the element, all it holds, and the deletion of what
holds it. `apply` checks it in the transaction that writes, before it looks at versions, so a lock
set a moment ago counts. A bot sets no lock either, so each lock is a person's. A bot may still move
or change a parent that holds a locked element, and drawing next to one may give it another order key
as long as its place does not change.

Restoring a version is a person's: `restoreVersion` and `copyVersion` have no bot caller, and no tool
may give them one. So a person can restore over what is locked, and a version comes back with the
locks it had.

A bot reads and changes the files of its own projects and the one its own thread draws in. Work that came through a
peer link gets neither.

## On the screen

The canvas is plain HTML and CSS, in
[`apps/web/src/components/design`](../../apps/web/src/components/design). It uses no drawing library.

- **Moving the view renders nothing.** The camera lives outside React and sets one CSS transform. A
  frame is drawn again only when its element object changes, so `followDesign` keeps the object of
  everything that did not. A test holds this.
- **The layer of a gesture ends with it.** `will-change` makes panning cheap and leaves what is
  enlarged blurred, so it is removed once the view stands still.
- **Every clip, `contain` or transform on an element costs at each step of a gesture**, because the
  browser sorts them all into layers. Put none on what a page holds by the hundred.
- **A frame clips only when something goes past its edges**, and only what is turned or sits between
  two units has a transform.
- **Names, outlines and sizes sit in a second layer**, in screen pixels at every zoom.
- **Where each page is looked at is kept on the device**, never in the file: two people would fight
  over one position. A full or unreadable storage costs only that position.
- **A thread opens its design on the page a person chose in it**, else on the one its bot worked on
  last (`design.workedPage`), else on the one the file was last open on. The journal keeps which
  thread each batch of a bot was asked in, and `designPage.ts` holds the choice. Once it is open,
  only an empty page gives way to the bot's, and only once the hands are free: another page takes
  the canvas away, with the line or the text on it. The journal is read from its newest change back,
  10,000 changes at most.
- **A change shows at once and is sent in turn.** A lost answer sends the same batch again. When
  someone else changed the element meanwhile, a setting is put on top of theirs; a deletion is
  refused and says so.
- **A popup opened from the canvas sends it its events.** It is a portal elsewhere on the page, and
  React hands events up its own tree. Every React handler of the canvas checks its target first (`isOnCanvas`).
- **An old version is shown in place of the file, and takes no change.** `useDesignHistory` hands the
  editor another `design` whose `change` does nothing. It remembers the last present revision the
  person saw, and restoring sends that one, however much was drawn since. The version stays shown
  until the restored file is here, so what it replaces does not flash.
  From the press on a version, `canEdit` is false and the canvas has only the tool that looks: it
  selects, to read or export, and drags the view. A change begun then could no longer be sent. What was being typed is sent first, and the version waits until
  that is saved.
- **A field can go away while someone types in it**: a click on the canvas changes the selection
  before the browser takes the focus, and React drops the `blur` of what it removes. The canvas takes
  the focus first, and each field uses `useUnsentText`.

### An empty file

`DesignWelcome` is all an empty canvas shows: a question and starting points while the file has no
element, a few words on an empty page otherwise. It leaves with the first element and stays away
while the panel is open, even when that element is deleted.

- **There is one composer, and it moves.** `useComposerPlace` keeps it in one DOM node that goes from
  the conversation to the welcome and back, so the draft, the attachments, the focus and the send are
  the same ones. Do not render a second one. It moves only when the panel covers the conversation;
  beside it, the starting points fill the composer where it is.
- **A drawing does not take the box from under someone who writes.** When the first element comes
  while the box holds something to send (a text, a file, an answer to a bot), one of its menus is open
  or a request is on its way, the question goes and the box stays in place until that is sent or they
  go on to something else in Design. A menu stands elsewhere on the page: `ComposerLane` knows it by
  the React events it hands up, so do not list menus. Any field over the message counts too, once it
  has a text. A refused request is shown with its reason.
- **A starting point sends nothing, and its words name Design.** A bot that also writes code could
  build the screen instead of drawing it.

### What a hand does

- **A gesture is a function from the pointer to operations** (`designChanges.ts`). While it lasts, the
  canvas shows them on the elements as they are by then (`withDesignOperations`); when it ends it
  sends them once, worked out again. What is seen is therefore what is saved, and a gesture that is
  given up leaves nothing. Do not send from a pointer move.
- **A gesture keeps from its start only what it changes**: how far it went, the sides it holds, the
  angle. The rest, holder included, is read when it is worked out, or it would undo what someone else
  changed meanwhile. A text is the same: what was typed is a change of the text that was opened, put
  into the text as it is by then.
- **Places are worked out on the page, then written in the space of what holds the element**
  (`designGeometry.ts`), since a frame may be turned. A gesture moves and sizes by whole units.
- **`designTree` keeps the node of everything that did not change**, so a drag draws one element.
- **What is under the pointer is computed, not asked of the browser**, so a thin line can be caught
  at any zoom and what a frame cuts cannot.
- **What is dropped goes into the frame under the pointer.** A frame laid on the page stays there, or
  arranging frames would nest them.
- **A text that grows is measured where it is shown** (`designText.ts`), since a character none of the
  fonts holds comes from the device. The size in the file is what it took where it was written, for
  whoever has no browser.
- **A color under a drag is shown and not sent.** Work out what is sent from the saved elements: the
  shown ones already have some of what the change adds.

### Colors, gradients, strokes and effects

[`designPaint.ts`](../../apps/web/src/components/design/designPaint.ts) turns the settings of an
element into what the browser paints. The panel has one file for each section, in
[`style/`](../../apps/web/src/components/design/style).

- **What this version cannot paint is left out and kept.** The panel lists it with nothing to change.
  An image that fills a text, the stroke of a text, and the spread or the inside shadow of anything
  but a frame, a rectangle or an ellipse are such cases.
- **A gradient's points are shares of the box, and it is painted in units.** A linear one has its
  colors at right angles to its line and a radial one is a circle, whatever the shape of the box. A
  box is painted by CSS and a free shape by SVG: both must give the same picture. Between a clear and
  a full color the two mix differently, so `svgStops` adds stops there.
- **The blur of a shadow is twice the deviation of its Gaussian**, as in `box-shadow`. `drop-shadow`,
  used for free shapes and text, takes the deviation itself. Three deviations out, nothing shows.
- **Free shapes and text cast few shadows** (`castShadows`): the front ones, up to a total blur. Each
  costs a pass over all it may cover, so more would freeze the page at a high zoom. They are one SVG
  filter that starts from the shape alone: chained `drop-shadow()`s double the work at each step. The
  panel says which ones are kept but not shown.
- **A list may have order keys that are none of ours**, such as "1" and "2" from a bot. A place next
  to one gives the whole list new keys (`placeDesignElements`).
- **A node has two rectangles.** `extent` is what the element covers, for picking and framing. `ink`
  adds what its strokes and effects paint around it, and decides what is out of view and what a frame
  has to clip. A new effect that paints outside must grow `inkAround`.
- **A setting names only itself** (`designEntries.ts`): one key of one entry, null to go back to what
  a missing one means. What someone else did to another setting or entry stays.
- **A slider shows with `onPreview` and saves once with `onSet`** (`useLookedFor`): a drag or a held
  key is one change and one undo. When what holds it closes, by Escape too, the old value is back.
- **The handles of a gradient are there while its settings are open.** A press on them does not close
  the popup. The canvas captures the pointer, so the press is what tells, not the click. In a narrow
  panel the settings cover the drawing: a button closes them and leaves the handles until the next
  press elsewhere.

### Images

[`images/`](../../apps/web/src/components/design/images) holds all of it: bringing a file in, painting
it, cropping it and its settings. `imageLayout.ts` alone says where an image goes in its box; the
canvas, the crop and both exports ask it.

- **A crop is a part of the image, in shares of it**, never of the box. Another image put in the same
  element therefore keeps the frame, the crop and the settings: only `asset` changes.
- **The bytes are read once and kept by their asset** (`imageFiles.ts`), as object URLs. An asset never
  changes, so nothing has to be read again while the page is open, and those no longer shown go first.
- **An image that is not there yet keeps its place.** The element has its size from the file, so
  nothing moves when the picture arrives. The panel says when one cannot be read.
- **A file is checked twice**: here to answer at once, on the server to be sure.
- **An export holds its images as `data:`**, and waits for them. An image used several times is in an
  SVG or a PDF once. It is there whole: what a crop hides can be found again in the file.
- **A photo goes into a PDF as the JPEG it is** (`export/pdf/pdfImages.ts`). It is painted again only
  when its colors are adjusted or follow a profile of its own.
- **An SVG is read, never shown.** `pastedSvg.ts` parses its text apart from the page and makes new path
  elements from the numbers and colors of the shapes it knows. Nothing of the text itself is kept: what
  is not a known shape is left out, and the app says how many elements were. Its length, its elements
  and its depth have a limit. Add a kind of element to that list, never one to refuse.

### Paths

A path keeps its curves in one text, `data`: absolute `M`, `L`, `C` and `Z` in the element's own box.
[`designPath.ts`](../../packages/shared/src/designPath.ts) reads and writes it for the client and the
server. Each `M` starts another part, and `fillRule` says whether one inside another is a hole.

- **It is no list with ids, so it is never merged.** Points have no name to tell whose is whose. It
  counts as a place: when someone else changed the points meanwhile, the batch is refused whole and
  says so (`isRedrawn`), and an undo leaves the path as it is. A name or a color still goes on top.
- **The server refuses `data` it cannot read**, with too many points or too far away. What is already
  stored stays.
- **Any path of SVG becomes ours with `designPathFromSvg`**: relative, shortened, quadratic curves and
  arcs. `fittedDesignPath` then gives the box its curves cover and leaves every curve where it was.
- **A file may give a path another box than its curves cover**, as an icon with room around it. What
  is clicked, cut and framed goes by the curves (`pathShape`).

### The pen

The pen draws a path and corrects the points of one that is there, whoever made it. What it is at is a
`PenState`, in [`penGestures.ts`](../../apps/web/src/components/design/pen/penGestures.ts): a first
point, a path being drawn, or one being corrected.

- **A press gives a function of the pointer**, as the other gestures do: shown as it goes, sent once
  at the end. One gesture or one button is one batch, so one undo.
- **The first point is not in the file.** Alone it draws nothing. The second one creates the path.
- **A path is not drawn into a frame that lays out what it holds**, which would move it between two
  presses. It goes in the closest free frame around that one, or on the page, in front. When its own
  frame begins to lay things out meanwhile, the drawing ends.
- **The points are aimed at in the path's own space**, from the page's point under the pointer, with
  a reach in pixels divided by the zoom. Turned frames and groups need nothing more. The closest
  wins, a point before the curve under it, and only the chosen point has handles to take.
- **The kind of a point is read from its handles** (`kindOf`), not stored: none is a corner, two that
  mirror each other are equal, any others are free. The end of an open path keeps one handle at most,
  since the file has no place for one that draws nothing.
- **A new point does not change the curve**: it is cut in two there (`withPointOn`).
- **Nothing goes over someone else's points.** A gesture keeps the `data` it began on. When that has
  changed by the end, or the path takes no change any more, nothing is sent and the person is told.
  The server refuses the rest, as pen batches are never sent on top.
- **A press first takes the number that was being typed**, which may move the points, and only then
  aims at them.

### Shapes that are combined

A `combination` holds shapes and is drawn as the one shape they make: united, cut out of the one at the
back, what they have in common, or what an odd number of them cover.
[`designCombine.ts`](../../packages/shared/src/designCombine.ts) works it out with `path-bool`, and
[`combine/`](../../apps/web/src/components/design/combine) has the rest.

- **What the shapes make is never in the file.** It would be wrong as soon as someone else, a bot or an
  undo changed one of them. Each side works it out from the shapes, and the screen keeps it until one
  of them changes.
- **It is drawn as a path** (`combinedAs`): `node.combined.node` is that path, under the id of the
  combination. The canvas, clicks and outlines read it, and an export gets it from `asDrawn`. Nothing
  that draws knows of combinations.
- **For the rest it is a group** (`isDesignGroup`): its own box only says what it turns around, it is
  drawn larger with its shapes, and Ungroup gives them back as they were. The server gives it the edges
  of all its shapes, which is close enough for what a bot is told.
- **It holds shapes only**, those `isCombinable` names. Their fill and stroke do not count.
- **A combination that takes too long fails.** The library is patched to count its steps and give up past
  `MOST_STEPS`, under a fifth of a second. Curves that lie on each other without the same ends need the
  most. The shapes are then drawn as they are, as in a group, and the panel says so (`hasFailed`). So
  does a combination that holds such a one.
- **A page combines its shapes a slice at a time**, so that one with thousands of icons opens at once.
  Those that a slice has no time for are `isPending`: also drawn as they are, never kept, and worked out
  at one of the next renders (`useCombining`). Until then, the page is not exported and they are not
  flattened.
- **The server never combines anything.** An older app gets each combination as a group of its shapes
  (`withoutCombinations`).
- **Copies share the result** (`combineMemory`), and what it is written as.
- **The first of them takes the file to format 4**, after 3 for components. A client that asks for less
  gets a group in the place of each. A server without the `designCombine` capability gets a path when a
  copy is put down there (`drawnAlone`), and the panel does not offer to combine.
- **A component may hold one, and one may hold no component.** Copies are expanded first, so each shows
  the combination, worked out once for all of them (`combineMemory`). A frame or a copy is no shape: the
  server refuses it in a combination. The path that flattening one leaves in a component has its name
  (`part`), so what copies say of it stays.
- **Flattening writes that same path in the file** in the place of the combination, so nothing moves on
  screen. The arrows that hang on it go to the path.

### Masks

A `mask` holds elements of any kind. One shape among them is not drawn, and cuts all the others
([`designMask.ts`](../../packages/shared/src/designMask.ts),
[`mask/`](../../apps/web/src/components/design/mask)).

- **The shape is the one with `cuts`**, or else the one in front. Making a mask writes `cuts` on the
  shape that was in front, so it stays the one whatever is put over it later. A hidden shape cuts
  nothing.
- **For the rest it is a group** (`isDesignGroup`). Removing the mask is Ungroup, so nothing is lost.
- **Only what shows is under the pointer.** The shape itself is found through its layer, and then on
  the drawing for as long as it is selected.
- **An arrow hangs on the whole mask**, as on a combination, and ends at the edges of its shape.
- **It takes the file to format 4 too.** A client that asks for less gets a group with a frame around
  the shape, which cuts along straight sides (`withoutMasks`). A server without the `designMasks`
  capability gets a plain group (`drawnAlone`).

### The pencil

A stroke is a `path` with a round line, so the pen corrects it like any other
([`pencil/`](../../apps/web/src/components/design/pencil)).

- **Every place the pointer went through counts** (`getCoalescedEvents`): a fast hand passes several
  between two frames.
- **The curves are worked out once, when the hand lets go** (`fitStroke`): as few as stay within about
  a pixel on screen of those places. Sharp turns stay sharp.
- `isRound` on a stroke does not raise the format: an older app draws square ends and keeps the
  setting. An older server refuses it, so it is not sent there.

### The settings of a text

- **A setting is the whole text's.** Parts of a text (`runs`) may say otherwise, as when an agent
  writes one word in bold: the panel then says "Mixed". Choosing a value sets it for the text and
  takes it out of every part, in one change (`textSettingPatch`).
- **A change that moves the letters also saves the size of the box** (`rewrite`), as typing does. The
  first line starts where it did, in a turned text too.
- **The box follows the text, keeps its width, or keeps its size** (`grow`). A width that is typed or
  dragged makes it keep that width.
- The panel has no vertical alignment and no italic, which the format has and the canvas draws.

### Fonts

A text is written with a font that comes with Yunoo or with one that was imported. The first are in
[`designFonts.ts`](../../packages/shared/src/designFonts.ts), for the server too. The rest is in [`fonts/`](../../apps/web/src/components/design/fonts).

- **The file has the name of a font, never its files.** Each of Yunoo's is declared under a
  name of its own (`Literata Variable`), so a font installed on one device never passes for it.
- **An imported font has a `fontFile` beside its name**: its `asset` and the weights it has. What
  changes one changes the other. A server or an app that does not know `fontFile` shows a missing font
  and keeps the setting.
- **What a font file is comes from its bytes**
  ([`readDesignFont.ts`](../../apps/server/src/design/fonts/readDesignFont.ts)), on the server. It is
  kept as it is, up to 10 MB. The browser opens it first, only to say at once what is wrong.
- **An imported font is drawn under a name made from its `asset`**, so it never passes for a font of
  the device or for another file of the same name. The page gets its bytes, not an address: the desktop
  app lets no font come from one.
- **One that did not come in is not missing**: the panel says that it could not be loaded, and it is
  asked for again until it is there. An export waits for it.
- **A font that is not there is shown in Inter, on every device, and said** in the panel and before an
  export. Do not ask the device for it: lines would break in other places on another one. The same
  holds for the default font, which is not the interface's.
- **Nothing is read before it is used.** The declarations come with the editor and the browser reads a
  file only for a text on the page. So the list of the panel is in the panel's own letters.
- **A font is read before it is chosen**, or the size saved with it would be that of another one. When
  it cannot be read, the text keeps the one it has.
- **To add one**: a license that lets it go into a file and reserves no name (these are cut into
  parts, which such a clause forbids), its own `LICENSE` in the package, and a line in both files.
  The license page is made from the packages.
- Chinese, Japanese, Korean, Arabic and emoji are in none of them and come from the device.

### Lists

A list is a setting of the whole text, and each line typed is an item.
[`designLists.ts`](../../apps/web/src/components/design/text/designLists.ts) makes the items for the
canvas, the ruler, the field and the export.

- **The indent is worked out, not measured**, so the field that is typed in wraps as the drawing does.
- **A marker is the browser's own** (`list-style-type`), outside of the line: it takes no part in how
  the line breaks. An SVG has none, so `textLayout.ts` writes it as text, where a copy says it is.

### Several elements

What is selected is a list of ids. What acts on it is in
[`designArrange.ts`](../../apps/web/src/components/design/designArrange.ts), and each action is one
batch, so one undo.

- **Such a batch is never put on top of someone else's change** (`isOnTop` is false). If one element
  changed meanwhile, all of it is refused and a message says so: half of an alignment is no
  alignment.
- **Every action starts from `outermost` or `movable`.** The first leaves out an element that is
  chosen with its holder, or it would move twice. The second also leaves out what is locked, by
  itself or by what holds it. Only copying, hiding and locking take locked elements.
- **A group has no edges of its own on the screen.** Its `outline` is around what it holds now; its
  `box` says only what it turns around. Use `outlinePlace` for what a person sees and `placeOf` for
  what is saved.
- **Several elements, or a group, change size to scale**: places, strokes, corners, effects and
  letters alike. A new setting that is a length goes into `looksToScale`. A group with something
  locked in it can be moved and turned, not resized.
- **A group goes when it holds nothing**, in the batch that emptied it: nobody could select it.
- **An area does not take the frame it is drawn in.** A frame on the page that holds something is
  taken only whole; otherwise the area was meant for what is in it.
- **Guides are worked out in the space of the frame that takes the element**
  ([`designGuides.ts`](../../apps/web/src/components/design/designGuides.ts)), so they follow a turned
  frame. They come from what is on screen, except what is hidden or moving. Control or Command leaves
  them out while it is held.
- **The keys of the drawing go before those of the app.** The editor lists them in
  `data-own-shortcuts`, and the app's own handler, which hears a key first, lets them through.

### A frame that lays out what it holds

A frame is free, or `layout.mode` is `row` or `column`. What it holds is then placed by
[`designLayout.ts`](../../packages/shared/src/designLayout.ts): the rules of CSS flexbox for the few
settings there are, without a browser. The canvas and the server both use it.

- **`designTree` puts the result in `node.box`**, so the canvas, the guides, the layers, exports and
  old versions all see the same places. Never read the `x`, `y`, `width` or `height` of a setting for
  an element that a frame lays out: ask its node.
- **A place that is worked out is not saved.** Two screens may measure a text differently, and each
  would correct the other without end. Places and sizes are written only when an element leaves such a
  frame or when the frame is free again (`freeFrame`), from what is on the screen of whoever does it.
  A side its frame stretched then no longer follows its content (`unstretched`), or it would shrink.
  A text whose words are not at the top then stops growing by itself too, or they would move up.
- **What a hand drags in such a frame takes a place in the order, never an `x` or a `y`**
  (`moveInLayout`). The place is worked out on the drawing from before the drag, since the others make
  room meanwhile: from the middle of what was already in the frame, from the pointer for what comes
  from elsewhere. Until it is let go, only the draft has it there, and a line shows where it goes.
- **The order of the elements is the layout's.** The first one is also drawn under the others.
- **`sizing` says what each side follows**: its own number, the room left in the frame (`fill`), or
  what is inside (`hug`). Read it with `sizingOf`, which knows what cannot follow: a group, a free
  path and a turned element keep their size and take the room of the upright box around them. A frame
  and what it holds cannot each follow the other, so `sizeAs` fixes one of the two.
- **Only a row wraps.** In a column, `wrap` is kept and ignored. A hidden element takes no room.
- **`layOutFrame` is the closest layout to what was put by hand** (`layoutFrom`): the order it is
  read, the usual gap, the margins that are there. Elements on top of each other are grouped, or they
  would be pulled apart, and a tilt of a few degrees is straightened. It is one batch.
- **`designLayoutCss` and `designSizeCss` say the same in CSS**, for a page made from a drawing. A
  browser test lays out hundreds of random frames both ways and compares them. Change the three
  together.
- **An older app ignores the layout** and shows the places last saved. It keeps the settings.

### Sending a change

A change is shown at once, on top of the file, and sent by
[`designOutbox.ts`](../../apps/web/src/components/design/designOutbox.ts), one batch after the other.

- **Only an answer of the server takes a change off the screen.** Without a connection the same batch,
  with the same id, is sent again until there is one, and a message says that it is not saved yet.
- **The outbox and the history belong to the file, not to the panel**, which can be closed meanwhile.
  They are in memory: what was not sent when the app closes is lost.
- **The news of a batch can come before its answer.** The file names its last batches, sent whole or
  not, so that one is not counted twice.
- **What was made on a change that is refused does not go either.** It counts on the version that
  change would have left, and a version is only a number: someone else's change may have it by then.
  This holds for a place, a deletion, an undo and what is put into the element, and is said once. A
  text and any other setting say the same wherever the element is, so they still go, and so does the
  rest, in order. No deletion goes, whatever it names: what a refused change had taken out of a frame
  is still in it.
- **A place is not written in another holder than the one it was worked out in**, on top or not.
- **A deletion takes along what this window did itself, and nothing else that is new.** Refused because
  something changed since the person looked, it goes again when all of it is as this window left it.
- **`designOutbox.random.test.ts` plays all this** in any order, against the server's own
  `planDesignBatch`. A new rule goes there too.
- **An element is never shown inside itself.** A move made here can meet one made elsewhere:
  `withDesignOperations` passes over the one that would close the loop, and the server refuses it. All
  that goes from an element up to its page counts on that.

### Undo and redo

Each window keeps its own history, in memory, for as long as the app is open
([`designHistory.ts`](../../packages/client-runtime/src/state/designHistory.ts)).

- **A step is read from the elements before and after a change**, so every change can be undone,
  pages included, without saying how. Change the file through `change` of `useDesignFile`, or the
  step is missing.
- **A value goes back only while it is still the one the step left.** What a bot or another window
  changed since stays, and a message says that not all went back. What a step changed of an element's
  place goes back together or not at all: half of it would be nowhere the element ever was. The rest
  of its place is not the step's, so a move is undone though someone resized the element since.
- **A new element goes away only with nothing of someone else in it**; a deleted one comes back with
  `restore`, which returns exactly what went along. What was taken out of a group goes back into it
  after the group is back; what was put into a new one leaves it before it goes.
- **An undo is never put on top of someone else's change.** Refused, it is back in the history, and
  refused again it leaves it, or nothing before it could be undone.
- **Undoing is a change like any other**, and what it did is the step to redo.

## An element in a message

What is selected on the canvas goes into the message being written, as a `design-element` context
record. [`design/messages`](../../apps/web/src/components/design/messages) holds all of it, and the
editor calls it at one place, `useDesignInMessages`.

- **Only the identity travels**: the file's owner, the element's id and its version when the message
  was sent. The bot reads the rest with its own tools, which open no file but its own. So a record
  that reaches a bot of another project gives it nothing.
- **The name is data.** Whoever drew the element chose it, so it stands quoted in the record and never
  in the marker among the user's words, which says the type.
- **A command still comes first.** A label goes before the text by itself, so `commandBeforeElements`
  puts a `/` command ahead of it at the send, and drops the label for a command that takes none.
- **A selection is told once**, to the message that was there. Only a selection made by hand touches a
  message, never an element that goes or comes back, nor another draft: a label that was taken away or
  sent does not come back by itself. Alone, a label is neither a draft nor a message.
- **Several selected elements give no label.** One label would name a single element and pass for all
  of them, so the one that is there leaves, even from a written message.
- **An element just drawn waits for the server**, so its version is a real one.
- **The record is read again at each send**, and a message about a deleted element, or one its reader
  could not open, stays in the composer and says why.
- **Only bots can open a design**, so a thread without one gets no label. In a new thread the selection
  waits for the bot.
- **A wait is for one message.** It ends when that message is sent or emptied, or when another draft
  opens. A selection made in an old version does not wait: it is never told.
  `designSelectionSequences.browser.test.tsx` holds these rules over every short series of gestures.
- **The `designInMessages` capability** says that the server knows the record. An older one would hand
  the bot a label without its element.

## Comments on elements

With the comment tool, each press on an element leaves a comment there. All of them go to the thread's
bot as one message, so it is one job.
[`design/comments`](../../apps/web/src/components/design/comments) holds the screen, and the server's
half is [`commentedElements.ts`](../../apps/server/src/design/comments/commentedElements.ts).

- **A comment that was not sent is a draft.** It stays on the device that wrote it, and never goes in
  the design file. Its pin stands at a share of its element's box, so it follows the element.
- **The message holds one `design-element` record for each comment**, with a `commentId`. The bot
  reads each comment after the marker of its element, as the user's own words.
- **What is sent is saved before it leaves**, whole, with its command id. After a lost answer, a closed
  app or a restart of the server, that same command goes again, and the server does a command once.
  Until the answer, its comments cannot change.
- **It always waits in the queue.** Steered into a job that runs, the comments would join work that has
  no limit.
- **The server holds the bot to the commented elements** and what they hold: `DesignFiles.apply`
  refuses the rest and names what is open. The limit is read from the message that started the turn. A
  turn that only goes on with earlier work, after a wake or a restart, has the limit of that work: of
  the turn it names, else of the last one that ran, compactions left out.
  A wake that names no turn may so take the limit of a neighbour: it loses its own, or keeps one that
  is not its own.
- **The limit is the job's.** A message steered into a job without comments, another thread that the
  bot opens, or the turn that another bot's answer starts, does not have it.
- **A server without `designComments` gets no comment tool**: it would not hold the bot to them.

### The answers

The bot answers each commented element with the `answer` of `design_update`, with or without a
change. [`commentWork.ts`](../../apps/server/src/design/comments/commentWork.ts) keeps the answers and
which batches go with which commented element, in the transaction of the batch itself. A batch goes
with the innermost commented element that it changes or adds to. Two comments of one message on the
same element share a row.

- **No drawing is kept twice.** What a batch replaced is in the journal, and "Before" is the version
  that the history reads: before the first change that still stands.
- **Taking a change back is one more batch of `DesignFiles`**, by the owner, with a batch id that the
  screen keeps across lost answers. It is a version of its own (`undone`), and nobody's version goes on
  past it, so what a hand drew just before stays in the list.
- **What someone else touched since stays as it is.** An element that a hand, or a bot's other work,
  changed after the bot is left alone, with all that the same comment changed, and the screen says so.
  A neighbour that only got another rank does not count. Nor is anything undone when an element
  would go back into what was put inside it since.
- **The journal forgets after 30 days**, and the answers go then too. A change whose journal is gone
  sooner is `lost`: it is shown, and cannot be taken back.
- **Keeping sets the new start.** It changes no drawing. When the bot goes on, the comment comes back,
  and "Before" and an undo stop at what was kept.
- **Answers do not follow a thread's pages into its project**: its earlier versions do not either.
- **While "Before" is on the canvas nothing can be drawn**, as with a version of the history.
- **A server without `designCommentWork`** is not asked, and shows nothing.

## What is saved for a whole file

A file may name colors and text styles, which its elements then follow. The rules are in
[`designLibrary.ts`](../../packages/shared/src/designLibrary.ts), the screen in
[`library/`](../../apps/web/src/components/design/library).

- **A saved color or style is an element** of type `color` or `text-style`, on a shelf (`library`) in
  place of a page. So batches, versions, undo and the journal hold for it as for any other.
- **What follows one keeps its own value beside the link** (`colorId` next to `color`, `textStyle`
  next to the settings of the letters). The value is only the last one known: read elements through
  `resolveDesign`, as `designTree` does, before drawing, measuring or describing them.
- **A change of a value ends the link.** `patchDesignProps` does it for a color, on the server as on
  the screen, and `rewrite` for the settings of a text. A patch that keeps a link names it again.
- **Deleting one moves it to a second shelf** (`library-kept`), which nothing lists. What followed it
  still does, in light and in dark frames alike.
- **A frame shows the light or the dark values** (`colorMode`), and what it holds does as it does. A
  color without a dark value has the light one everywhere.
- **The first of them takes the file to format 2.** A client that asks for less (`format` in
  `subscribe` and `readVersion`) gets the drawing with its values and no shelf, and may look at it
  only. A server from before opens the file, shows the last values known, and refuses to change it.
- **Elsewhere, only the look goes along.** A copy pasted into a file that does not have what it
  follows takes the values. A copy that follows nothing keeps format 1, for an app from before.
- **A bot names them** (`savedStyles.ts`): `design_list` gives the names, a color or `textStyle` may
  be one, and an answer says the name where an element follows it.
- **Code has a variable for each saved color** (`codeColors.ts`), written on the outermost tag and
  again on a frame that shows the other value. In every other export a color is its value.

## Components and their copies

A frame may be a component (`role: "component"`). A copy of it is an element of type `instance`, which
shows what the component holds and follows it. The rules are in
[`designCopies.ts`](../../packages/shared/src/designCopies.ts), the screen in
[`copies/`](../../apps/web/src/components/design/copies).

- **The file saves a copy as one element**: the component it shows, its place, and what it says
  instead (`overrides`, by the path of the part in the component). Changing the component never writes
  to a copy, so it cannot erase what a copy says. An override whose part is gone stays, for when an
  undo brings the part back.
- **What is seen has the parts too.** `expandDesignCopies` makes the copy a frame, with elements
  named `copy/part`. Such an id is never sent: `ownOperations` turns a change of what is seen into one
  of the copy. A part takes a text, colors, effects and an image of its own. The rest is the
  component's, and `copyPatch` answers null for it.
- **A component cannot show itself**, even through others. The server refuses a batch that would do
  it, and one after which the copies of the file would show too many elements (`shownSizes`).
- **A component that is deleted while a copy shows it goes to the `library-kept` shelf**, and stays
  there. "Restore the original" moves it back to a page.
- **Detaching is one batch**: the copy goes, and elements that look the same take its place. A copy
  that was in it stays a copy.
- **The first copy or component takes the file to format 3.** A client that asks for less gets each
  copy as a frame with real ids, and may look at it only.
- **Elsewhere, a copy is a drawing.** Pasted where its component is, it stays linked. In another file
  it becomes plain elements, while the component itself is pasted as one.
- **A bot names the component and the parts** (`copies.ts` beside the tools): `component: "Card"`,
  `parts: {"Title": {text}}`.

A component may have several states, such as normal and hovered
([`designStates.ts`](../../apps/web/src/components/design/copies/designStates.ts)).

- **Each state is a component**, in a frame of `role: "variants"`. That frame has the name of the
  component, and the order of the states is that of the frame. A copy shows one of them, so choosing
  another only changes its `component`.
- **The same part has one name in every state** (`part`), so what a copy says of it holds in all of
  them. "Add a state" sets it. States drawn apart have no such names: `showComponent` then matches the
  parts by their own name and type.
- **Deleting a state that copies show asks which one they take instead**, and both are one batch.
  Deleting it another way, as a bot does, keeps it for its copies as any deleted component.
- **All the states stay together** when their frame is deleted and a copy still shows one of them.

## Notes and arrows

A note is a text with a color behind it (`note`), and an arrow is a line whose ends may hang on
elements (`from`, `to`). Neither is a type of its own. The rules are in
[`designNotes.ts`](../../packages/shared/src/designNotes.ts) and
[`designArrows.ts`](../../packages/shared/src/designArrows.ts), what a hand does in
[`designLines.ts`](../../apps/web/src/components/design/designLines.ts).

- **A note is as tall as its words**, with room around them and a least height that follow the size of
  its letters. Nobody sets its height.
- **Where an arrow goes is worked out, never saved.** `routeLine` gives it from the places of what its
  ends hang on, the same on the screen and on the server. So a box that moves writes nothing on its
  arrows, and two people who move two boxes are never in conflict over the arrow between them.
- **Its own place is for an end with nothing to hang on.** An end whose element is gone, or on another
  page, is where that place says. Deleting an element therefore writes, in the same batch, where its
  arrows are, and leaves `from` and `to` as they are: undoing hangs them on it again.
- **An arrow takes no room**: a frame does not lay it out (`isInDesignFlow`), and it does not make
  its group larger.
- **It is in what holds both of its ends**, or a frame would cut it. An element that goes into another
  frame takes its arrows along.
- **An arrow between two parts of a component joins the parts of each copy.** The ids of its ends are
  renamed wherever those of elements are: in a copy, a paste, a new state, a detached copy and a page
  copied from a version (`withLineEnds`). A copy itself is one element to an arrow, not its parts.
- **It hangs on a combination as a whole**, and is never in one, which holds only shapes. On the server
  it stops at the edges of all the shapes, as the server combines nothing.
- **It does not go around what is between its ends.**
- **The first note, attached or curved line takes the file to format 5**, whether it is created or an
  element becomes one. A client that asks for less gets a note as a frame with a text in it, and an
  arrow as a straight line where it goes (`plainNotes.ts`), and may look at them only. One that reads
  format 4 still gets combinations and masks (`forFormat`).
- **A server without `designNotes`** is offered none of it: no note tool, and lines hang on nothing.
- **A bot joins two elements by their ids or keys**, and gives no place (`arrows.ts` beside the tools).
  The list says `a→b` for such a line.

## From screen to screen

An element may open a screen when it is tapped, and "Try" goes through the screens of a page. The
rules are in [`designScreens.ts`](../../packages/shared/src/designScreens.ts), for every app, and the
screen of the computer in [`links/`](../../apps/web/src/components/design/links).

- **A screen is a frame, or a copy, that the page itself holds.** The frame around the states of a
  component is none.
- **A link is one setting of the element that is tapped** (`link`: the screen, the transition, its
  duration and direction), and the first screen one of the page (`start`). Both are optional, so the
  file keeps its format. A server or an app from before keeps them and does not show them.
- **A link to a screen that is gone stays**, for when an undo brings the screen back. It is marked on
  the drawing and in the panel, `design_look` names it, and a tap in a trial says so and opens nothing.
- **The link of a component is not that of its copies**: two buttons made from one rarely open the same
  screen. A link on a part of the component is in each copy.
- **A copy that is a screen stays one when it is detached**: what opened it, and the page that starts
  with it, name the new frame in the same change. A copy that goes back to its original keeps its link.
- **What is copied together stays linked together.** Pasted elements, and a page taken from a version,
  open the new screens. A link to a screen that is not on the page it is put on is left out.
- **A trial changes nothing and saves nothing.** It is drawn over the editor, which stays as it was
  under it, so quitting shows the same place. A tap opens the link of the nearest element around what
  is under the pointer. The keys have one button for each link, in reading order. When someone deletes
  the screen that is shown, the one before it is.

## Tracks

A bot that is asked for several directions draws them side by side, and one is kept or some are mixed.
The panel's part is in [`tracks/`](../../apps/web/src/components/design/tracks).

- **A track is a frame that the page itself holds, with one setting** (`track`: its idea, in a
  sentence). Its title is its name. The setting is optional, so the file keeps its format. An app from
  before shows plain frames. One track alone, or a hidden one, offers no choice and is not marked.
- **Each track is a frame of its own**, drawn on its own. One that comes out empty or half drawn, or
  that the server refuses, leaves the others as they are.
- **Keeping one deletes the others and takes the mark away, in one change**: one undo brings all of it
  back. A track the user locked is not deleted, and stays as a plain frame.
- **That change is a version of its own** (`keepsDesignTrack`), even right after another change by the
  same hand, and a bot still at its request goes on in another one. The version before it thus has every
  track as it was last changed, for as long as versions are kept.
- **A copy of a component that is a track is none**: `track` is left out like the other settings of the
  frame alone.
- **A request about the tracks is a message to the bot of the thread**, with one label for each track,
  from left to right, so "the first" means the same to both. It waits for its turn behind the work in
  progress. Without an answer from the server its words stay in the field, and the same message goes
  again, which the server takes once. The words last as long as the window.

## What a bot draws with

A bot has seven tools, in [`toolkits/design`](../../apps/server/src/mcp/toolkits/design): list, read,
look, create, update, move and delete, and the `show` of every bot. They act on the file of the bot's own thread, or of its
project, and take no other target. While Design is off the seven are not listed, and a call is
refused.

- **The tools hold no rule of their own on the file.** Each change is one `DesignFiles.apply` with
  the version the bot read. A refusal comes with the element as it is now, so the bot decides again.
- **One element, one change.** A `design_create` call takes up to 20 elements and saves them one by
  one. They appear one after the other, and a refusal in the middle says which ones are drawn.
- **A Stop is checked inside `apply`, once the change's turn has come** (`stillAllowed`). The check at
  the start of a call is too early: the call may wait, or draw many elements. The run stays active
  until its agent hears of the Stop, so the request to stop is what counts. A background subagent
  outlives its turn, and a Stop is then written on that finished turn: the check looks at the turn the
  call began in and at the latest one. A turn that merely ends stops nothing.
- **Settings have short forms** (`fill`, `stroke`, `text`, `radius`) in
  [`botSettings.ts`](../../apps/server/src/mcp/toolkits/design/botSettings.ts). One is shown only when
  it says exactly what is stored. The file itself never holds them.
- **A path is any path of SVG.** Its box is worked out from the curves unless the bot gives a size,
  and a new size alone draws them larger, as under a hand.
- **A bot brings in no address and no style.** It may name an image its design file already uses, or
  one attached to its own conversation (`attachment`), and a font only by its name: one that comes
  with Yunoo, or one that the user imported and that the file is written with. It never sees or sends
  `fontFile`.
- **A layout given or ended by a bot does what it does by hand** (`designPlaces.ts`): elements are put in
  the order they are read, or keep their places. It groups and straightens nothing. It is refused
  when that would move an element the user locked right in that frame, as far as the server can tell
  from sizes it may have estimated. Another gap, a larger neighbor, another order or a frame around it
  still moves a locked element, and so does arranging a group that holds one.
- **The server cannot measure a text** (`textSizes.ts`): it takes the size a screen saved, or
  estimates it from the usual width of a letter in its font, and then the answer says so. A bot that
  changes what the size depends on takes the saved one away, so no later call believes it. An
  estimate is never saved as the size of a text: one that has none and leaves such a frame is told to
  grow (`grow`), so the screen measures it.
- **The list gives no x and y for what a frame lays out**, and `fill` or `hug` in place of a size.
- **Deleting what holds others takes their code**, a digest of all that is inside, from the list or
  the element. A revision would not do: the bot also learns newer ones from its other calls, without
  seeing what they changed.
- **`design_look` answers with a picture and with words.** Only a browser draws an element as the
  screen does, so there is no second drawing engine: see [the picture a bot gets](#the-picture-a-bot-gets).
  The words name what is wrong, which is easy to miss in a picture. They come alone, with the reason,
  when there is no picture.
- **What says no parent goes on the page the bot drew on last**, in this call or an earlier turn, else
  on the first one. A bot and its assistants share that page.
- **`show` opens a page or an element beside the chat** and writes nothing in the drawing. Its name has
  no `design_`: it opens [the other tools of Yunoo](./10_web-ui.md#what-a-bot-shows) too, each with a setting of
  its own.

## The layers

[`layers/`](../../apps/web/src/components/design/layers) lists what the shown page holds, as a tree
under the pages. What is in front comes first, the reverse of the order keys.

- **Arranging leaves the drawing where it is.** `moveLayer` takes the place on the page and writes it
  in the space of the new holder. A turned group without a size of its own turns around the middle of
  what it holds, so it is put back where it was when something comes in or goes out.
- **It is one batch, and never goes on top of someone else's change** (`isOnTop` of `change`): their
  change may have put the layer elsewhere, and the place just worked out would be wrong. A name, a
  padlock and an eye are settings like any other, and go on top.
- **Where a drag goes is worked out from the rows as they are now**, at each render and once more when
  it ends. A bot may add rows under the pointer meanwhile.
- **A hand moves nothing that is locked, and puts nothing into it**, as on the canvas. A person can
  still rename, hide and unlock it.
- **Only the rows in view are drawn**, plus the current one and the one being dragged. The focus stays
  on the tree (`aria-activedescendant`), so a row that goes away does not take the keyboard along.
  Rows of one height make this a slice of a list: do not let one grow.
- **What gets selected always has its row**: what holds it opens (`useOpenLayers`). A search shows
  everything it finds and leaves what was open as it was. Nothing is arranged in a search, since rows
  between two others may be missing.

## Exporting

[`export/`](../../apps/web/src/components/design/export) makes a PNG, an SVG, a PDF or the code of each selected
element, in the browser and from what is shown: an old version exports that version, and someone who
may only read can export too. Nothing is sent to the server.

Several selected elements give one file each, all of them or none, saved together in one zip: past ten
downloads at once, a browser drops the others and says nothing. One that is selected with its holder
is only in the holder's file, and a hidden one gives none, which the panel says. A group is exported
around what it holds, not with its own box.

- **A PNG is drawn by the canvas's own component.** `DesignShape` is rendered apart, written as HTML
  in an SVG `foreignObject`, and the browser paints that at the chosen scale. Do not draw shapes a
  second time here. A test compares each family of elements with a screenshot of the canvas.
- **An image drawn that way loads nothing and inherits nothing**: fonts go in it as `data:`, and the
  few rules of the app that `DesignShape` counts on are in `RULES`. A class added to `DesignShape`
  has to be added there, or the comparison fails.
- **An SVG is built from the elements, node by node** (`drawingSvg.ts`), never from HTML or a string.
  A name or a text can therefore only be text. The file has no script, no link and no address other
  than its own fonts.
- **An SVG holds only what shows** (`drawingInk.ts`): not what every frame around it cuts away, nor
  what is transparent, nor the names or ids of layers. The name of the exported element is its title.
  A text cut in part is in it whole, and the panel says so. What another shape covers stays: the file
  is there to be edited.
- **An SVG says everything CSS does, except a blur of what is behind** (`drawingSvg.ts`): gradients,
  strokes, shadows and blurs are ordinary SVG, blends are a class. Other apps may not read the last
  two. The panel says when a blur behind is lost. A blend does not reach through a frame that cuts
  and has no fill of its own.
- **Effects count in what shows**: a shadow or a blur makes the file larger, and what a frame cuts
  away is still in the file while its shadow reaches back in.
- **A PDF is made of the elements of the SVG** ([`pdf/drawingPdf.ts`](../../apps/web/src/components/design/export/pdf/drawingPdf.ts)),
  so what the SVG holds is in it too. Teach a new kind of element to the SVG first. A tag the PDF does
  not know yet goes in as a picture, never left out.
- **In a PDF, only what is blurred is a picture**: soft shadows, a blur, and a line with a character
  that no font of the app holds, which the panel says. The rest is sharp at any size. A shadow is the
  picture and what casts it stays sharp in front.
- **Letters of a PDF are outlines of the app's font files**, each named by what it writes (a font of
  type 3), so they can be selected and searched. `fontkit` reads the files and places the letters as the
  browser does. It is loaded with the first PDF that has a text, never before.
- **An imported font is written into a PDF like the others**, whatever its kind of file. A line of
  letters that `fontkit` cannot read, or that have colors of their own, goes in as a picture and the
  panel says so: it never comes out in another font.
- **A frame as large as a paper is exported on that paper, to the edge**
  ([`pdf/paper.ts`](../../apps/web/src/components/design/export/pdf/paper.ts)). Another drawing is a page
  of its own size, or sits whole in the middle of the paper that is chosen.
- **Lines of text are read from the browser**, which is the one that broke them (`textLayout.ts`).
  An SVG has each line at its place, as text that can still be selected.
- **A file holds the fonts it uses.** The panel says before the export which ones are missing, and
  which characters none of the fonts has.
- **Code is the canvas's own HTML, said for another page** ([`code/`](../../apps/web/src/components/design/export/code)).
  `codeTree.ts` reads what `DesignShape` drew for the PNG, keeps the tags, attributes and classes it
  knows, and refuses the rest: the panel then says that no code can be written. Something new in
  `DesignShape` has to be added there, or the comparison with the canvas fails.
- **In code, a frame with an automatic layout follows the width of the page**, by the CSS that
  `designLayoutCss` and `designSizeCss` give. Everything else has the place and the size it was drawn
  with, and the panel says so. That goes for a part of such a frame too: one with a width of its own, or a
  text as wide as its words, may go past the edge of a narrow page.
- **Code is copied only when it is that of the drawing as it is now.** The preview may be behind while a
  change is prepared, and a clipboard does not wait: the button does.
- **What someone typed is a value in the code**, never a part of it. `codeText.ts` alone writes HTML
  and React, escapes each value, and gives ids and the component names of its own. The code has no
  script, and no address but its images as `data:`. Past a million characters it is only a file.
- **Code names its fonts and does not hold them**, which the panel says. An imported one has the name
  it was imported with.
- **The size is that of what shows**, not of the box: outlines, letters and what goes past a frame
  that does not cut are in it. Hidden elements are not, in either file.
- **Limits are checked before painting** (`exportFile.ts`). A browser gives an empty image past its
  own, so one pixel is read back too.

## The picture a bot gets

`design_look` opens [`design/look`](../../apps/web/src/components/design/look) in the headless browser
that `html_preview` uses, and photographs it. The page is `DesignShape` once more, measured as an export is.
The web build makes it ([`designLook.ts`](../../apps/web/vite/designLook.ts)) as one file,
`design-look.html`, beside the web app: a server has it wherever it serves the app. One that runs from
source has it after `vp run build` in `apps/web`.

- **The page can reach nothing.** The server puts the elements, the images and the fonts in it
  ([`DesignPictures`](../../apps/server/src/design/picture/DesignPictures.ts)). Its policy allows no
  address, and the browser refuses every request but the page itself.
- **The files are read as the bot**, through `besideFile`: only those of a design that it may read, and
  only those that the element names, or that the fonts of its page do.
- **The sizes in the description are the browser's.** The page answers with the box of each element and
  the height of the lines of each text. Without it, `placesOf` lays out the frames with estimated texts,
  and a problem is named only past a wider margin.
- **Everything has a limit.** The longest side is 1568 pixels, and the answer gives the scale. The files
  weigh at most 24 MB together, a heavy picture is taken again smaller, and after 10 seconds the bot gets
  the words alone. A browser that is not installed yet is installed meanwhile, and the bot is told to
  look again.
- **The canvas around the drawing is light or dark** as on the device that shows the bot's thread, and
  light when none does. It has the app's standard colors, not those of a theme. The colors of the
  drawing itself follow its frames.

## On the phone

The mobile app shows designs, comments on them, and does not change them. It has no renderer of its own: `DesignShape`
draws there too, in a WebView, built by
[`generate-design-view.mts`](../../apps/mobile/scripts/generate-design-view.mts) from
[`design/phone`](../../apps/web/src/components/design/phone) when Metro starts. Keep the imports of that folder, and of
`design/look`, to Design itself and the shared packages: one `~/lib/utils` brings the whole web app along.

- **The page can reach nothing.** It has no address, a policy without a network, and one script, its
  own ([`design-document.ts`](../../apps/mobile/src/features/design/design-document.ts)). The app reads
  the file, the images and the fonts, and hands them over; both sides read each other's messages
  through [`designPhone.ts`](../../packages/shared/src/designPhone.ts). `originWhitelist` lets every
  address through on purpose: the library opens in the phone's browser those it leaves out, and
  `onShouldStartLoadWithRequest` is what refuses them all.
- **Only what changed crosses over.** `followDesign` keeps the object of an element until it changes,
  and `drawingCommands` sends the others. A page that the system ended gets everything again.
- **The camera belongs to the page**, the names around it to the app: the page says which screen is
  shown, and the app writes its name and lists the others. A screen is a frame of the page.
- **The last version seen stays on the device**, with its images and fonts, in the client cache: the
  kinds `design` and `design-file`, each with a limit in
  [`mobile-database.ts`](../../apps/mobile/src/persistence/mobile-database.ts). They go with the
  rest of the machine's cache.
- **A file of a newer format is not shown.** The server sends one without what the client cannot
  draw, which is enough to look at beside the editor, and a wrong screen on its own.
- **Comments are the same as on the computer**: their store and their message are in
  [`designComments.ts`](../../packages/client-runtime/src/state/designComments.ts), and each client
  keeps its own unsent ones. The page says which element a finger pressed, with a longer reach than a
  mouse has. The phone hands the message to its outbox, which sends it once the machine answers, even
  after a restart. They go to the bot of the thread that the design was opened from.

## A bot's hand on the canvas

[`DesignGestures`](../../apps/server/src/design/DesignGestures.ts) keeps, in memory, the last gesture
of each thread whose bot is at work in a design. `design.bots` streams the whole list at each change.
A tool never waits for it, and a slow client gets only the latest.

- **A hand leaves with the work.** The end of the turn, a Stop, a question to the user and the
  deletion of the thread each remove it. A background subagent has no turn to end, so its hand leaves
  20 seconds after its last gesture. A client empties its list as soon as the connection is lost, and
  a restarted server starts with none.
- **The tip is the origin of the drawing**, in the layer of names and outlines. Its place is in page
  units times `--design-zoom`: a zoom or a pan costs no script, and the hand keeps its size.
- **Nothing is replayed.** A new gesture replaces what is left of the last one and starts from where
  the hand is. The faster they come, the faster it goes, down to going straight to the last.
- **React draws a hand once.** [`BotCursor`](../../apps/web/src/components/design/cursor/BotCursor.ts)
  moves it, all hands on one frame loop that stops with the last movement. With reduced motion, each
  gesture is a still drawing at its place.
- **An element is measured on the drawn page**, so text and layout give the point they really have.
  One that is not drawn falls back on its settings.

## The work of a bot, from the chat

A chat shows what its bot draws in two places: a small view that floats while the bot works, and a
card that stays in the conversation. Both also cover what a bot's assistants draw.

- **The server says where to show a hand.** `DesignGestures` adds a `view` to it: the chat, its turn,
  the page, and the last time the view had to come in front (`opened`). That is the first change to
  each page in a turn, or a `show`, never a read. The chat of an assistant is the one of the bot it
  works for, found by going up the threads of the same bot.
- **One window floats, not two.** The view is a third source of the floating browser's
  [player](../../apps/web/src/components/preview/ThreadPreviewMiniPlayer.tsx), with its places, its
  sizes and its setting. So a new page or a `show` takes the place of a browser, and a mere change
  does not.
- **One hand is followed at a time** ([`designMiniViews.ts`](../../apps/web/src/components/design/mini/designMiniViews.ts)):
  another takes over when it leaves, does nothing for 8 seconds, or when another one is shown.
- **Closed by hand, the view stays closed for that turn**, which the device remembers. A view that
  became the full Design is not closed: it floats again when the panel closes, while the bot works.
- **The view draws at most five times a second**, only what is in sight, and in a transition, so the
  chat goes first. It follows the bot outside the chat's own state: a gesture draws nothing else.
- **The card is written by the server** ([`ShownCards`](../../apps/server/src/orchestration-v2/ShownCards.ts)),
  one for each page and turn, as a `shown` item of the conversation. Once a finished
  turn folds its work, its cards are right above the reply. Before that, and in a turn that folds
  nothing, they stay where they were written.
- **A card has a name and a target**, and nothing in it belongs to Design alone. The target keeps the
  thread that drew, which leads to the file. An app that does not know the target keeps the name and
  asks for an update; one that does not know `shown` items leaves the card out. The page's present
  name comes from `design.pages`, which sends no drawing.
- **A click chooses nothing.** It opens the full Design on what the view showed, and leaves the
  message being written alone.
