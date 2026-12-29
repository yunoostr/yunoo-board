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
