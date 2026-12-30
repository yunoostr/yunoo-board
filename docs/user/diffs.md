# Diffs and workspace files

Inspect changes, browse or edit workspace files, and send line-specific feedback directly to your agent without leaving the thread.

## Diff pane

Open the Diff pane in the right panel and choose a source from the source picker:

- **Changes**: Full branch comparison against your base branch.
- **Uncommitted**: Current working-tree changes.
- **Latest turn**, or **Turn** and a number: Files edited, committed, or conflict-resolved by that turn (excludes unrelated files brought in by `git pull`/`merge`/`rebase`).
- **Commits**: Inspect up to the newest 100 local commits individually.

In [multi-repo projects](./multi-repo-projects.md), use the repository picker beside the source picker to filter by repository.

- **Find in diff**: Click into a diff and press `mod+f` to search across all loaded files (automatically unfolds matching files; `Enter` / `Shift+Enter` navigates matches).

## Workspace files

Open files from agent file links, the file picker, or the Diff pane to read or edit them beside the conversation (editing over a remote connection requires `filesystem:write`).

- Supports syntax-highlighted code/JSON, rendered and raw views for Markdown, HTML, CSV, and TSV, PDF previews, and ZIP browsing. Large files open automatically when the app and environment run on the same machine. If a remote file exceeds the preview download limit, select **Load anyway**.
- Files outside the workspace open read-only.
- Files and pull requests an agent lists on their own at the end of a reply show as rows under it, where you can open each one. Web and desktop download a file; the phone app hands it to the phone's share sheet. A file outside the thread's project or worktree, or named in a sentence, stays a link.

## Inline review comments

Select lines in any diff or workspace file to leave a review comment. Comments attach to your composer as inline context chips so you can collect feedback across multiple files and send it to the agent in one message.

## Diff settings

Configure defaults in **Settings → Diffs & pull requests**:

- **Diff layout**: Unified (stacked) or split (side-by-side).
- **Diff colors**: Standard or colorblind-friendly palettes.
- **Hide whitespace changes**: Ignore whitespace-only edits.
- **Default diff file state**: Expanded or collapsed by default.
- **Open subagents, pull requests, and changes panels proactively**: Automatically open the relevant panel when something new appears.
- **Open pull requests in Yunoo**: Open PR and local commit links inside Yunoo instead of an external browser (`Cmd/Ctrl+Click` always opens in your external browser).
