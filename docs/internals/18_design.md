# Design

A design file is a tree of elements (pages, frames, shapes, text) that a person and an agent draw in
together. It stays hidden behind the `designEnabled` server setting: while it is off, the server
refuses every read and every change. The format is in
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

## Whose file it is

A project has one file, shared by its threads. All threads without a project share one hidden scratch
project, so their file belongs to the thread instead. `DesignFiles` recognizes the scratch project by
its folder and fails when it cannot tell: a wrong "no" would show one thread's drawings to the others.

- A thread that gets a project takes its pages along, with the same ids. This happens when the thread
  moves, when it is opened and at startup, whichever comes first. Whoever has the thread open is
  then shown the project's file, even when nothing was drawn before.
- Deleting a thread deletes its own file, never its project's.
- Deleting a project keeps its file in the database, out of reach.

A bot reads and changes the files of its own projects and of its own thread. Work that came through a
peer link gets neither.
